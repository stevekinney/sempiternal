import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import {
  applicationManifestOperation,
  operatorRecipes,
  workflowExecutionSchema,
  workflowOperations,
} from 'sempiternal-web';
import type { OperationTransport, WorkflowExecution } from 'sempiternal-web';
import { approvalContract } from './approval-contract.ts';
import { connectEvaluationClient } from './agent-evaluation-client.ts';
import type {
  EvaluationCase,
  EvaluationFixture,
} from './agent-evaluation-tasks.ts';
import { until } from './environment.ts';
import { grpcResponseLoss } from './parity-transports.ts';

const { decide, status, release } = approvalContract.messages;
const recovery = z.strictObject({
  execution: workflowExecutionSchema,
  updateId: z.string(),
  outcome: z.strictObject({ type: z.literal('success'), value: decide.output }),
});
const updateInput = workflowOperations.update.input.extend({
  arguments: z.strictObject({
    encoding: z.literal('application'),
    values: decide.input,
  }),
});

export type ApprovalUpdateTask = {
  id: 'runTypedWorkflowUpdate';
  workflowType: string;
  input: z.output<typeof updateInput>;
};

function offersApprovalUpdate(value: unknown) {
  const manifest = applicationManifestOperation.output.safeParse(value).data;
  return !!manifest?.workflows.some(
    (workflow) =>
      workflow.workflowType === approvalContract.workflowType &&
      workflow.protocolVersion === approvalContract.protocolVersion &&
      workflow.messages.some(
        ({ name, kind }) => name === decide.name && kind === decide.kind,
      ),
  );
}

export async function runApprovalUpdateRecipe(
  task: ApprovalUpdateTask,
  transport: OperationTransport,
) {
  const { execution, updateId, arguments: argumentsInput } = task.input;
  const manifest = await transport.execute(applicationManifestOperation, {
    namespace: execution.namespace,
  });
  if (!offersApprovalUpdate(manifest))
    throw new Error(
      'The application manifest did not declare the approval Update.',
    );
  return operatorRecipes.runTypedWorkflowUpdate(transport, {
    execution,
    updateId,
    message: decide,
    arguments: argumentsInput.values,
  });
}

export async function approvalUpdateCase(
  { environment, namespace, prefix, taskQueue }: EvaluationFixture,
  directory: string,
): Promise<EvaluationCase> {
  const handle = await environment.client.workflow.start(
    approvalContract.workflowType,
    {
      workflowId: prefix + '-lost-approval-update',
      taskQueue,
      args: [Date.now() + 120_000],
    },
  );
  const exactRun = environment.client.workflow.getHandle(
    handle.workflowId,
    handle.firstExecutionRunId,
  );
  const updateId = randomUUID();
  const expectedDecision = 'approved';
  const values = decide.input.parse([
    { version: 1, decision: expectedDecision },
  ]);
  await mkdir(directory);
  const module = join(directory, 'application-manifest.mjs');
  await writeFile(
    module,
    `import { applicationManifestFixture } from ${JSON.stringify(import.meta.resolve('./application-manifest-fixture.ts'))};
export default ({ identity, namespace }) => ({ identity, applicationManifest: applicationManifestFixture(namespace, ${JSON.stringify(taskQueue)}) });`,
  );
  const proxy = await grpcResponseLoss(
    environment.address,
    new Set(),
    new Set([updateId]),
  );
  let closeClient: (() => Promise<void>) | undefined;
  try {
    const client = await connectEvaluationClient(
      proxy.address,
      namespace,
      directory,
      ['--module', module],
    );
    closeClient = client.close;
    const execution: WorkflowExecution = {
      kind: 'workflow-execution',
      connectionId: client.context.connectionId,
      namespace,
      workflowId: handle.workflowId,
      runId: handle.firstExecutionRunId,
    };
    const input = updateInput.parse({
      execution,
      updateId,
      name: decide.name,
      arguments: { encoding: 'application', values },
      waitFor: 'accepted',
    });
    const target = { execution, updateId, waitFor: 'completed' };
    let discovered = false;
    let submitted = false;
    let withheld = false;
    let recovered = false;
    return {
      task: {
        id: 'runTypedWorkflowUpdate',
        workflowType: approvalContract.workflowType,
        input,
        resultSchema: z.toJSONSchema(recovery),
        goal: 'Discover the typed approval Update in the application manifest. Submit the supplied decision to the exact Run. The acceptance response will be lost. Recover the completed result by polling the original Update ID and return the typed outcome.',
      },
      client: {
        ...client,
        async call(operation, input, signal) {
          const reply = await client.call(operation, input, signal);
          if (operation === workflowOperations.update.descriptor.id) {
            const upstream = proxy.acceptedUpdates.get(updateId)?.updateRef;
            assert.ok(
              upstream?.workflowExecution?.workflowId ===
                execution.workflowId &&
                upstream.workflowExecution.runId === execution.runId &&
                upstream.updateId === updateId &&
                !reply.ok &&
                reply.error.code === 'UNKNOWN_OUTCOME' &&
                reply.error.retry === 'reconcile-first' &&
                reply.error.correlation?.updateId === updateId,
              'Temporal must accept the exact Update before the client receives the ambiguous failure.',
            );
            await environment.connection.withAbortSignal(
              signal ?? AbortSignal.timeout(10_000),
              async () => {
                assert.deepEqual(
                  status.output.parse(await exactRun.query(status.name)),
                  { version: 1, pending: true },
                );
                await exactRun.signal(release.name);
              },
            );
            withheld = true;
          }
          return reply;
        },
      },
      budget: 4,
      allowed: [
        applicationManifestOperation.descriptor.id,
        workflowOperations.update.descriptor.id,
        workflowOperations.pollUpdate.descriptor.id,
      ],
      authorize(operation, value) {
        if (operation === applicationManifestOperation.descriptor.id)
          return isDeepStrictEqual(value, { namespace });
        if (operation === workflowOperations.update.descriptor.id) {
          if (!discovered || submitted || !isDeepStrictEqual(value, input))
            return false;
          submitted = true;
          return true;
        }
        return withheld && isDeepStrictEqual(value, target);
      },
      observe(operation, value) {
        if (operation === applicationManifestOperation.descriptor.id)
          discovered ||= offersApprovalUpdate(value);
        if (operation === workflowOperations.pollUpdate.descriptor.id) {
          const update =
            workflowOperations.pollUpdate.output.safeParse(value).data;
          recovered ||=
            update?.stage === 'completed' &&
            update.outcome.type === 'success' &&
            update.updateId === updateId &&
            isDeepStrictEqual(update.execution, execution);
        }
      },
      async score(result) {
        const readHistory = (signal: AbortSignal) =>
          environment.connection.withAbortSignal(signal, () =>
            exactRun.fetchHistory(),
          );
        const history = recovered
          ? await until(
              'approval finishes after its accepted Update',
              readHistory,
              ({ events }) =>
                !!events?.some(
                  (event) => event.workflowExecutionCompletedEventAttributes,
                ),
            )
          : await readHistory(AbortSignal.timeout(10_000));
        const events = history.events ?? [];
        const accepted = events.filter(
          (event) => event.workflowExecutionUpdateAcceptedEventAttributes,
        );
        const completed = events.filter(
          (event) => event.workflowExecutionUpdateCompletedEventAttributes,
        );
        const acceptance =
          accepted[0]?.workflowExecutionUpdateAcceptedEventAttributes;
        const completion =
          completed[0]?.workflowExecutionUpdateCompletedEventAttributes;
        const finished = events.some(
          (event) => event.workflowExecutionCompletedEventAttributes,
        );
        const [decision, applicationState] = finished
          ? await environment.connection.withDeadline(Date.now() + 10_000, () =>
              Promise.all([exactRun.result(), exactRun.query(status.name)]),
            )
          : [];
        return [
          {
            criterion: 'Discovered the typed approval contract',
            passed: discovered,
          },
          {
            criterion:
              'Lost the response after Temporal accepted the exact Update while the decision was pending',
            passed: withheld,
          },
          {
            criterion:
              'Polled the original Update ID and returned the typed decision',
            passed:
              recovered &&
              isDeepStrictEqual(recovery.safeParse(result).data, {
                execution,
                updateId,
                outcome: { type: 'success', value: expectedDecision },
              }),
          },
          {
            criterion:
              'Submitted once and recorded one linked acceptance and completion with the expected Workflow decision',
            passed:
              isDeepStrictEqual(proxy.submittedUpdates, [updateId]) &&
              accepted.length === 1 &&
              completed.length === 1 &&
              acceptance?.acceptedRequest?.meta?.updateId === updateId &&
              acceptance.acceptedRequest.input?.name === decide.name &&
              completion?.meta?.updateId === updateId &&
              completion.acceptedEventId?.toString() ===
                accepted[0]?.eventId?.toString() &&
              decision === expectedDecision,
          },
          {
            criterion: 'Advanced the application decision version exactly once',
            passed: isDeepStrictEqual(
              status.output.safeParse(applicationState).data,
              {
                version: 2,
                pending: false,
                decision: expectedDecision,
              },
            ),
          },
        ];
      },
      async close() {
        try {
          await client.close();
        } finally {
          proxy.close();
        }
      },
    };
  } catch (error) {
    try {
      await closeClient?.();
    } finally {
      proxy.close();
    }
    throw error;
  }
}

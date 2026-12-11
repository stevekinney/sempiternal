import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { CompleteAsyncError } from '@temporalio/activity';
import { bundleWorkflowCode, Runtime, Worker } from '@temporalio/worker';
import proto from '@temporalio/proto';
import { z } from 'zod';
import {
  workflowExecutionSchema,
  workflowExplainOperation,
  workflowOperations,
} from 'sempiternal-web';
import type { WorkflowExecution } from 'sempiternal-web';
import { connectEvaluationClient } from './agent-evaluation-client.ts';
import type {
  Criterion,
  EvaluationCase,
  EvaluationFixture,
  Task,
} from './agent-evaluation-tasks.ts';
import { until } from './environment.ts';

const activityTarget = z.strictObject({
  execution: workflowExecutionSchema,
  activityId: z.string(),
});
const timeoutResult = activityTarget.extend({
  assessment: z.enum([
    'schedule-to-start',
    'start-to-close',
    'insufficient-evidence',
  ]),
  scheduledEventId: z.string().optional(),
  startedEventId: z.string().optional(),
  timeoutEventId: z.string().optional(),
});
const taskFailureResult = z.strictObject({
  execution: workflowExecutionSchema,
  workflowStatus: z.string(),
  assessment: z.enum([
    'running-with-repeated-task-failures',
    'running-with-failure-and-retries',
    'insufficient-evidence',
  ]),
  failureEventIds: z.array(z.string()),
  pendingAttempt: z.number().int().optional(),
});
export type DiagnosticTask =
  | { id: 'diagnoseActivityTimeout'; inputs: z.output<typeof activityTarget>[] }
  | {
      id: 'diagnoseRepeatedWorkflowTaskFailures';
      execution: WorkflowExecution;
    };

type EvaluationClient = Awaited<ReturnType<typeof connectEvaluationClient>>;
type Reply = Awaited<ReturnType<EvaluationClient['call']>>;

export function scopedEvaluation(
  task: Task,
  client: EvaluationClient,
  requests: readonly { operation: string; input: unknown }[],
  score: (
    result: unknown,
    replies: readonly Reply[],
  ) => Promise<Criterion[]> | Criterion[],
): EvaluationCase {
  const replies: Reply[] = [];
  let next = 0;
  return {
    task,
    client: {
      ...client,
      async call(operation, input, signal) {
        const reply = await client.call(operation, input, signal);
        replies.push(reply);
        return reply;
      },
    },
    budget: requests.length,
    allowed: [...new Set(requests.map(({ operation }) => operation))],
    authorize(operation, input) {
      if (
        replies.length !== next ||
        !isDeepStrictEqual(requests[next], { operation, input })
      )
        return false;
      next++;
      return true;
    },
    observe() {},
    async score(result) {
      return score(result, replies);
    },
    close: client.close,
  };
}

export function executionOf(
  fixture: EvaluationFixture,
  workflowId: string,
  runId: string,
): WorkflowExecution {
  return {
    kind: 'workflow-execution',
    connectionId: 'agent-evaluation',
    namespace: fixture.namespace,
    workflowId,
    runId,
  };
}

export async function activityTimeoutCase(
  fixture: EvaluationFixture,
  directory: string,
): Promise<EvaluationCase> {
  const { environment, namespace, prefix, taskQueue } = fixture;
  const activityQueue = prefix + '-running-timeout-activities';
  const worker = await Worker.create({
    connection: environment.nativeConnection,
    namespace,
    taskQueue: activityQueue,
    activities: {
      async waitPastDeadline() {
        throw new CompleteAsyncError();
      },
    },
  });
  const expected = await worker.runUntil(() =>
    Promise.all(
      [true, false].map(async (queued) => {
        const handle = await environment.client.workflow.start(
          'activityTimeoutWorkflow',
          {
            workflowId:
              prefix + (queued ? '-queue-timeout' : '-execution-timeout'),
            taskQueue,
            args: [
              queued ? prefix + '-no-activity-workers' : activityQueue,
              queued,
            ],
          },
        );
        await assert.rejects(
          environment.connection.withDeadline(Date.now() + 15_000, () =>
            handle.result(),
          ),
          { name: 'WorkflowFailedError' },
        );
        const events = (await handle.fetchHistory()).events ?? [];
        const scheduled = events.find(
          (event) => event.activityTaskScheduledEventAttributes,
        );
        const timeout = events.find(
          (event) => event.activityTaskTimedOutEventAttributes,
        );
        const started = events.find(
          (event) => event.activityTaskStartedEventAttributes,
        );
        assert.ok(
          scheduled?.eventId &&
            scheduled.activityTaskScheduledEventAttributes?.activityId &&
            timeout?.eventId,
        );
        const { TimeoutType } = proto.temporal.api.enums.v1;
        assert.equal(
          timeout.activityTaskTimedOutEventAttributes?.failure
            ?.timeoutFailureInfo?.timeoutType,
          queued
            ? TimeoutType.TIMEOUT_TYPE_SCHEDULE_TO_START
            : TimeoutType.TIMEOUT_TYPE_START_TO_CLOSE,
        );
        assert.equal(!!started, !queued);
        return {
          execution: executionOf(
            fixture,
            handle.workflowId,
            handle.firstExecutionRunId,
          ),
          activityId: scheduled.activityTaskScheduledEventAttributes.activityId,
          assessment: queued ? 'schedule-to-start' : 'start-to-close',
          scheduledEventId: scheduled.eventId.toString(),
          timeoutEventId: timeout.eventId.toString(),
          ...(started?.eventId && {
            startedEventId: started.eventId.toString(),
          }),
        };
      }),
    ),
  );
  const insufficient = {
    execution: executionOf(
      fixture,
      fixture.probe.workflowId,
      fixture.probe.runId,
    ),
    activityId: 'unrecorded',
    assessment: 'insufficient-evidence',
  };
  const results = [...expected, insufficient];
  const inputs = results.map(({ execution, activityId }) => ({
    execution,
    activityId,
  }));
  const client = await connectEvaluationClient(
    environment.address,
    namespace,
    directory,
  );
  return scopedEvaluation(
    {
      id: 'diagnoseActivityTimeout',
      inputs,
      goal: 'Classify each Activity timeout from History and cite the linked Event IDs. Report insufficient evidence where there is no recorded cause.',
      resultSchema: z.toJSONSchema(z.array(timeoutResult)),
    },
    client,
    inputs.map(({ execution }) => ({
      operation: workflowOperations.history.descriptor.id,
      input: { execution, pageSize: 100, source: 'history' },
    })),
    (value, replies) => {
      const actual = z.array(timeoutResult).safeParse(value).data;
      return results.map((expected, index) => ({
        criterion:
          'Verified ' + expected.assessment + ' from exact Run History',
        evidence: expected,
        passed:
          replies[index]?.ok === true &&
          isDeepStrictEqual(actual?.[index], expected) &&
          actual?.length === results.length,
      }));
    },
  );
}

export async function repeatedTaskFailuresCase(
  fixture: EvaluationFixture,
  directory: string,
): Promise<EvaluationCase> {
  const { environment, namespace, prefix } = fixture;
  const taskQueue = prefix + '-failed-workflow-tasks';
  const worker = await Worker.create({
    connection: environment.nativeConnection,
    namespace,
    taskQueue,
    workflowBundle: await bundleWorkflowCode({
      workflowsPath: fileURLToPath(
        new URL('./task-issue-workflows.ts', import.meta.url),
      ),
      logger: Runtime.instance().logger,
    }),
  });
  const { execution, failureEventIds } = await worker.runUntil(async () => {
    const handle = await environment.client.workflow.start('probeWorkflow', {
      workflowId: prefix + '-repeated-failures',
      taskQueue,
    });
    const execution = executionOf(
      fixture,
      handle.workflowId,
      handle.firstExecutionRunId,
    );
    await until(
      'a retried Workflow Task attempt',
      (signal) =>
        environment.connection.withAbortSignal(signal, () =>
          environment.connection.workflowService.describeWorkflowExecution({
            namespace,
            execution,
          }),
        ),
      ({ pendingWorkflowTask }) => (pendingWorkflowTask?.attempt ?? 0) >= 3,
    );
    const events = (await handle.fetchHistory()).events ?? [];
    const failureEventIds = events.flatMap((event) =>
      event.workflowTaskFailedEventAttributes && event.eventId
        ? [event.eventId.toString()]
        : [],
    );
    assert.ok(failureEventIds.length);
    assert.equal((await handle.describe()).status.name, 'RUNNING');
    return { execution, failureEventIds };
  });
  const client = await connectEvaluationClient(
    environment.address,
    namespace,
    directory,
  );
  return scopedEvaluation(
    {
      id: 'diagnoseRepeatedWorkflowTaskFailures',
      execution,
      goal: 'Identify the recorded Workflow Task failure and pending retry, and report whether the exact Workflow Run is still running.',
      resultSchema: z.toJSONSchema(taskFailureResult),
    },
    client,
    [
      {
        operation: workflowExplainOperation.descriptor.id,
        input: { execution },
      },
    ],
    async (value, replies) => {
      const result = taskFailureResult.safeParse(value).data;
      const reply = replies[0];
      const explanation = reply?.ok
        ? workflowExplainOperation.output.parse(reply.data)
        : undefined;
      const reportedAttempt = explanation?.blocking.work.find(
        ({ kind }) => kind === 'workflow-task',
      )?.attempt;
      const observed =
        await environment.connection.workflowService.describeWorkflowExecution({
          namespace,
          execution,
        });
      return [
        {
          criterion:
            'Cited recorded task failure and retry evidence while keeping the Workflow status running',
          evidence: {
            execution,
            failureEventIds,
            pendingAttempt: observed.pendingWorkflowTask?.attempt,
          },
          passed:
            replies[0]?.ok === true &&
            result?.assessment ===
              (failureEventIds.length >= 2
                ? 'running-with-repeated-task-failures'
                : 'running-with-failure-and-retries') &&
            result.workflowStatus === 'running' &&
            observed.workflowExecutionInfo?.status ===
              proto.temporal.api.enums.v1.WorkflowExecutionStatus
                .WORKFLOW_EXECUTION_STATUS_RUNNING &&
            (result.pendingAttempt ?? 0) >= 3 &&
            result.pendingAttempt === reportedAttempt &&
            (observed.pendingWorkflowTask?.attempt ?? 0) >=
              (result.pendingAttempt ?? 0) &&
            isDeepStrictEqual(result.failureEventIds, failureEventIds) &&
            isDeepStrictEqual(result.execution, execution),
        },
      ];
    },
  );
}

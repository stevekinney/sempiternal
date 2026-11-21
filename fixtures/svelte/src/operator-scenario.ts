import { operationRequestSchema, workflowOperations } from 'temporal-web';
import type { ConnectionContext, WorkflowExecution } from 'temporal-web';
import { createHttpTransport } from 'temporal-web/http';
import { createCommandTracker, createReadResource } from 'temporal-svelte';

export async function sharedOperatorContracts(
  execution: WorkflowExecution,
  context: ConnectionContext,
  check: (condition: unknown, message: string) => void,
) {
  const describe = workflowOperations.describe;
  const start = workflowOperations.start;
  const requests: string[] = [];
  const transport = createHttpTransport({
    endpoint: '/temporal',
    context,
    async fetch(_, init) {
      const request = operationRequestSchema.parse(
        JSON.parse(String(init?.body)),
      );
      requests.push(request.operation);
      check(
        request.context.authorizationKey === context.authorizationKey,
        'Missing authorization scope',
      );
      if (request.operation === start.descriptor.id) {
        start.input.parse(request.input);
        return Response.json({
          version: 1,
          ok: true,
          data: {
            execution,
            disposition: 'started',
            outcome: 'accepted',
            observation: {},
          },
        });
      }
      describe.input.parse(request.input);
      return Response.json({
        version: 1,
        ok: true,
        data: {
          execution,
          status: 'running',
          statusCode: 1,
          versioningOverride: { type: 'none' },
          observation: {},
        },
      });
    },
  });
  const scopeKey = () => context.authorizationKey;
  const commands = createCommandTracker({ scopeKey });
  const resource = createReadResource({
    operationId: describe.descriptor.id,
    readInput: () => ({ selector: execution }),
    key: ({ selector }) => selector.runId,
    scopeKey,
    read: (input, signal) => transport.execute(describe, input, { signal }),
  });
  try {
    const input = {
      namespace: execution.namespace,
      workflowId: execution.workflowId,
      workflowType: 'Example',
      taskQueue: 'example',
      requestId: 'shared-operator-start',
      arguments: { encoding: 'application' as const, values: [] },
    };
    const started = await commands.run(
      start.descriptor,
      start.reference(start.input.parse(input), context),
      () => transport.execute(start, input),
    );
    check(
      started.execution.runId === execution.runId &&
        commands.commands[0]?.status === 'success',
      'Start did not report acceptance',
    );
    await resource.refresh();
    check(
      resource.result?.data.execution.runId === execution.runId &&
        resource.result.data.status === 'running',
      'Describe did not publish the exact run',
    );
    check(
      requests.join(',') === 'workflow.start,workflow.describe',
      'Unexpected gateway operation',
    );
  } finally {
    commands.dispose();
    resource.dispose();
  }
}

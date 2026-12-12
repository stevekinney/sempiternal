import { createReadResource } from 'temporal-svelte';
import { operationRequestSchema, workflowOperations } from 'sempiternal-web';
import type {
  ConnectionContext,
  OperationOutput,
  WorkflowExecution,
} from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';

export async function workflowResultScenario(
  execution: WorkflowExecution,
  context: ConnectionContext,
  check: (condition: unknown, message: string) => void,
) {
  const operation = workflowOperations.result;
  const data = {
    execution,
    status: 'completed',
    eventId: '8',
    result: [],
  } satisfies OperationOutput<typeof operation>;
  const transport = createHttpTransport({
    endpoint: '/temporal',
    context,
    async fetch(_, init) {
      const request = operationRequestSchema.parse(
        JSON.parse(String(init?.body)),
      );
      const input = operation.input.parse(request.input);
      check(
        request.operation === operation.descriptor.id &&
          input.execution.runId === execution.runId,
        'Workflow result was requested for the wrong Run',
      );
      return Response.json({ version: 1, ok: true, data });
    },
  });
  const resource = createReadResource({
    operationId: operation.descriptor.id,
    readInput: () => ({ execution }),
    key: (input) => input.execution.runId,
    scopeKey: () => context.authorizationKey,
    read: (input, signal) => transport.execute(operation, input, { signal }),
  });
  try {
    await resource.refresh();
    const terminal = resource.result?.data;
    check(
      terminal?.status === 'completed' &&
        terminal.execution.runId === execution.runId &&
        terminal.eventId === '8',
      'Workflow result did not publish the exact Run and its close event',
    );
  } finally {
    resource.dispose();
  }
}

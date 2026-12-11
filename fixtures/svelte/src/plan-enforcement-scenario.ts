import { createCommandTracker } from 'temporal-svelte';
import {
  operationRequestSchema,
  scheduleOperations,
  TemporalOperationError,
} from 'sempiternal-web';
import type { ConnectionContext } from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';

export async function planEnforcementScenario(
  context: ConnectionContext,
  namespace: string,
  check: (condition: unknown, message: string) => void,
) {
  const operation = scheduleOperations.delete;
  const input = { namespace, scheduleId: 'review-required' };
  const resource = operation.reference(input, context);
  const transport = createHttpTransport({
    endpoint: '/temporal',
    context,
    async fetch(_, init) {
      const request = operationRequestSchema.parse(
        JSON.parse(String(init?.body)),
      );
      check(
        request.operation === operation.descriptor.id,
        'Plan policy checked the wrong operation',
      );
      return Response.json(
        {
          version: 1,
          ok: false,
          error: {
            code: 'FORBIDDEN',
            operationId: request.operation,
            resource,
            message: 'This host requires a verified operation plan.',
            retry: 'do-not-retry',
            outcome: 'not-dispatched',
          },
        },
        { status: 403 },
      );
    },
  });
  const commands = createCommandTracker({
    scopeKey: () => context.authorizationKey,
  });
  try {
    await commands.run(operation.descriptor, resource, () =>
      transport.execute(operation, input),
    );
    throw new Error('Svelte command accepted a plan-policy rejection');
  } catch (error) {
    check(
      error instanceof TemporalOperationError &&
        error.detail.code === 'FORBIDDEN' &&
        error.detail.outcome === 'not-dispatched',
      'Svelte lost the plan policy rejection',
    );
  }
}

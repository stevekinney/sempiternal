import { TemporalOperationError } from 'sempiternal-web';

// Shared, reactive controls a test flips to change the scope a resource reads under, or how the
// transport answers.
export function createControls() {
  const controls = $state({
    connectionId: 'local',
    authorizationKey: 'key-1',
    namespace: 'default',
    mode: 'ok' as 'ok' | 'forbidden' | 'internal',
  });
  return controls;
}

export type Controls = ReturnType<typeof createControls>;

const failure = (code: 'FORBIDDEN' | 'INTERNAL') =>
  new TemporalOperationError({
    code,
    operationId: 'workflow.count',
    message: code,
    retry: code === 'INTERNAL' ? 'safe-to-retry' : 'do-not-retry',
    outcome: 'not-dispatched',
  });

/** A transport that answers every read from the controls: the count is 2 in `orders` and 1 elsewhere. */
export function createControlledTransport(controls: Controls) {
  const requests: { namespace: string }[] = [];
  return {
    requests,
    transport: {
      get context() {
        return {
          connectionId: controls.connectionId,
          authorizationKey: controls.authorizationKey,
        };
      },
      async execute(
        _operation: unknown,
        input: { criteria: { namespace: string } },
      ) {
        const { namespace } = input.criteria;
        requests.push({ namespace });
        await new Promise((resolve) => setTimeout(resolve, 20));
        if (controls.mode === 'forbidden') throw failure('FORBIDDEN');
        if (controls.mode === 'internal') throw failure('INTERNAL');
        return {
          count: namespace === 'orders' ? 2 : 1,
          groups: [],
          observation: {},
        };
      },
    },
  };
}

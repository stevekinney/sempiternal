import {
  TemporalOperationError,
  type OperationError,
  type OperationTransport,
} from 'sempiternal-web';

export type Call = { id: string; input: unknown };
export type Handlers = Record<string, (input: never, calls: Call[]) => unknown>;

/**
 * An in-memory transport that answers each operation from a script and validates every answer
 * against the operation's output schema, so a script that drifts from the contract throws.
 */
export function scriptedTransport(handlers: Handlers) {
  const calls: Call[] = [];
  const transport = {
    context: { connectionId: 'local', authorizationKey: 'key' },
    async execute(
      operation: {
        descriptor: { id: string };
        output: { parse(value: unknown): unknown };
      },
      input: unknown,
    ) {
      const id = operation.descriptor.id;
      calls.push({ id, input });
      const handler = handlers[id];
      if (handler === undefined) throw new Error(`No script for ${id}`);
      const answer = await handler(input as never, calls);
      if (answer instanceof Error) throw answer;
      return operation.output.parse(answer);
    },
  };
  return { calls, transport: transport as unknown as OperationTransport };
}

export function failure(
  code: OperationError['code'],
  operationId: string,
  message: string,
  outcome: OperationError['outcome'] = 'not-dispatched',
) {
  return new TemporalOperationError({
    code,
    operationId,
    message,
    retry: code === 'UNKNOWN_OUTCOME' ? 'reconcile-first' : 'do-not-retry',
    outcome,
  });
}

/** Markup wraps long sentences, so compare text with whitespace collapsed. */
export const bodyText = () =>
  (document.body.textContent ?? '').replace(/\s+/g, ' ');

export const ofOperation = (calls: Call[], id: string) =>
  calls.filter((call) => call.id === id);

export const digest = 'c'.repeat(64);
export const planFor = (operation: string, input: object) => ({
  version: 1,
  connectionId: 'local',
  request: { operation, input },
  selection: { type: 'exact', count: 1 },
  preconditions: [],
  preparedAt: Date.now(),
  expiresAt: Date.now() + 5 * 60_000,
  limitations: [],
  digest,
});

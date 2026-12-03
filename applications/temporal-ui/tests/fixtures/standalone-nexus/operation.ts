// A stubbed standalone Nexus operation and the gateway handlers that serve it, validated against
// each operation's output schema by the stub, so a drifting fixture throws. The `observation`
// record is untyped on the wire, so its fields here are the camelCase names Temporal's own
// message carries, with times and durations as `{ seconds, nanos }`.

import {
  capabilityHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

const text = (value: string) => Buffer.from(value, 'utf8').toString('base64');

export const operationId = 'charge-7781';
export const runId = '7d2f1a90-3c54-4b8e-a1f6-92e0c5d4b318';
export const namespace = 'payments';
export const path = `/connections/local/namespaces/${namespace}/nexus-operations/${encodeURIComponent(operationId)}/runs/${runId}`;

export const jsonPayload = (value: unknown) => ({
  metadata: { encoding: text('json/plain') },
  data: text(JSON.stringify(value)),
});

export const inputValue = {
  orderId: 'ord-7781',
  amount: 4200,
  currency: 'USD',
};
export const resultValue = { chargeId: 'ch_7781', status: 'captured' };

export const stamp = (milliseconds: number) => ({
  seconds: String(Math.floor(milliseconds / 1000)),
  nanos: (milliseconds % 1000) * 1_000_000,
});
export const span = (seconds: number) => ({
  seconds: String(seconds),
  nanos: 0,
});

/** Every instant in the fixtures is a fixed one, so the same page renders the same words each run. */
export const clock = {
  scheduled: Date.UTC(2026, 10, 20, 21, 12, 1),
  failed: Date.UTC(2026, 10, 20, 21, 12, 2),
  closed: Date.UTC(2026, 10, 20, 21, 12, 3),
  next: Date.UTC(2099, 0, 5, 21, 34, 10),
};

export const failure = {
  message: 'payments handler returned 503',
  source: 'TypeScriptSDK',
  info: { type: 'application' as const, attributes: { type: 'Unavailable' } },
};

type Status =
  'running' | 'completed' | 'failed' | 'canceled' | 'terminated' | 'timed-out';
type State = 'scheduled' | 'backing-off' | 'started' | 'blocked';
const statusCodes: Record<Status, number> = {
  running: 1,
  completed: 2,
  failed: 3,
  canceled: 4,
  terminated: 5,
  'timed-out': 6,
};
const stateCodes: Record<State, number> = {
  scheduled: 1,
  'backing-off': 2,
  started: 3,
  blocked: 4,
};

/** The answer of `standalone-nexus.describe`. */
export function describeOperation(options: {
  status: Status;
  state?: State;
  observation?: Record<string, unknown>;
  lastAttemptFailure?: typeof failure;
  cancellation?: 'scheduled' | 'succeeded';
  callbacks?: Record<string, unknown>[];
  input?: object;
}) {
  const { status, state = 'started' } = options;
  return {
    runId,
    info: {
      status,
      statusCode: statusCodes[status],
      state,
      stateCode: stateCodes[state],
      links: [],
      ...(options.lastAttemptFailure === undefined
        ? {}
        : { lastAttemptFailure: options.lastAttemptFailure }),
      ...(options.cancellation === undefined
        ? {}
        : {
            cancellationInfo: {
              state: options.cancellation,
              stateCode: options.cancellation === 'scheduled' ? 1 : 3,
              attempt: 1,
              observation: {},
            },
          }),
      observation: {
        operationId,
        runId,
        endpoint: 'payments',
        service: 'payments',
        operation: 'charge',
        attempt: 1,
        scheduleTime: stamp(clock.scheduled),
        ...options.observation,
      },
    },
    input: options.input ?? jsonPayload(inputValue),
    ...(options.lastAttemptFailure === undefined
      ? {}
      : { lastAttemptFailure: options.lastAttemptFailure }),
    completionCallbacks: options.callbacks ?? [],
  };
}

export const completed = () =>
  describeOperation({
    status: 'completed',
    observation: {
      closeTime: stamp(clock.closed),
      executionDuration: { seconds: '1', nanos: 400_000_000 },
    },
  });

export const running = () =>
  describeOperation({ status: 'running', state: 'started' });

export const backingOff = () =>
  describeOperation({
    status: 'running',
    state: 'backing-off',
    lastAttemptFailure: failure,
    observation: {
      attempt: 2,
      lastAttemptCompleteTime: stamp(clock.failed),
      nextAttemptScheduleTime: stamp(clock.next),
    },
  });

export const failed = () =>
  describeOperation({
    status: 'failed',
    lastAttemptFailure: failure,
    observation: {
      closeTime: stamp(clock.closed),
      lastAttemptCompleteTime: stamp(clock.closed),
    },
  });

export const pending = () => ({
  state: 'pending' as const,
  runId,
  waitStage: 1,
});
export const done = (value: unknown = resultValue) => ({
  state: 'completed' as const,
  runId,
  waitStage: 2,
  outcome: {
    type: 'success' as const,
    payloads: [jsonPayload(value)] as [ReturnType<typeof jsonPayload>],
  },
});

export const digest = 'e'.repeat(64);
export const accepted = () => ({
  data: { outcome: 'accepted', observation: {} },
});

/** The sealed plan `plan.prepare` and `plan.show` return for whichever request they were given. */
export function planHandlers(apply: StubHandlers[string]): StubHandlers {
  const plan = (request: unknown) => ({
    version: 1,
    connectionId: 'local',
    request,
    selection: { type: 'exact', count: 1 },
    preconditions: [],
    preparedAt: Date.now(),
    expiresAt: Date.now() + 5 * 60_000,
    limitations: [],
    digest,
  });
  return {
    'plan.prepare': (input) => ({
      data: plan((input as { request: unknown }).request),
    }),
    'plan.show': (input) => ({ data: (input as { plan: unknown }).plan }),
    'plan.apply': apply,
  };
}

/** Everything the page reads: the description, the result, and the host's verdict on each action. */
export function operationHandlers(
  options: {
    describe?: () => ReturnType<typeof describeOperation>;
    result?: StubHandlers[string];
    dispatch?: 'direct' | 'review-plan-required';
  } = {},
): StubHandlers {
  return {
    'connection.capabilities': capabilityHandler(
      options.dispatch ?? 'review-plan-required',
    ),
    'standalone-nexus.describe': () => ({
      data: (options.describe ?? completed)(),
    }),
    'standalone-nexus.result': options.result ?? (() => ({ data: done() })),
  };
}

export const refusal = (
  code: 'UNSUPPORTED' | 'DISABLED' | 'NOT_FOUND' | 'FORBIDDEN',
) =>
  ({
    error: {
      code,
      message: `The server answered ${code}.`,
      retry: 'do-not-retry',
      outcome: 'not-dispatched',
    },
  }) as const;

/** `connection.capabilities` where the host answers differently for chosen operations. */
export function capabilitiesWith(
  entryFor: (operation: string) => Record<string, unknown> = () => ({}),
): StubHandlers[string] {
  return (input) => ({
    data: {
      observedAt: Date.now(),
      checks: (input as { checks: { operation: string }[] }).checks.map(
        ({ operation }) => ({
          operation,
          installation: 'installed',
          authorization: 'allowed',
          capability: { state: 'supported', maturity: 'stable' },
          dispatch: 'review-plan-required',
          ...entryFor(operation),
        }),
      ),
    },
  });
}

// A stubbed standalone activity and the gateway handlers that serve it, validated against each
// operation's output schema by the stub, so a drifting fixture throws. The `observation` record is
// untyped on the wire, so its fields here are the camelCase names Temporal's own message carries,
// with times and durations as `{ seconds, nanos }`.

import {
  capabilityHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

const text = (value: string) => Buffer.from(value, 'utf8').toString('base64');

export const activityId = 'resize-image-42';
export const runId = '0b1c5f3e-8a52-4c1e-9d7a-5f4a1b7c2e90';
export const namespace = 'payments';
export const path = `/connections/local/namespaces/${namespace}/activities/${encodeURIComponent(activityId)}/runs/${runId}`;

export const jsonPayload = (value: unknown) => ({
  metadata: { encoding: text('json/plain') },
  data: text(JSON.stringify(value)),
});

export const inputValue = {
  source: 's3://media-uploads/originals/42.png',
  width: 640,
  format: 'webp',
  quality: 80,
};

/** `{ seconds, nanos }` for a point in time. */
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
  scheduled: Date.UTC(2026, 10, 20, 21, 31, 2),
  firstFailure: Date.UTC(2026, 10, 20, 21, 31, 4),
  secondFailure: Date.UTC(2026, 10, 20, 21, 33, 10),
  closed: Date.UTC(2026, 10, 20, 21, 34, 20),
  /** Far enough ahead that the next attempt always lies in the future. */
  next: Date.UTC(2099, 0, 5, 21, 34, 10),
};

export const failure = {
  message: 'image service returned 503',
  source: 'TypeScriptSDK',
  info: {
    type: 'application' as const,
    attributes: { type: 'ServiceUnavailable' },
  },
};

const policy = {
  initialInterval: span(1),
  backoffCoefficient: 2,
  maximumInterval: span(100),
  maximumAttempts: 5,
};

type Status =
  | 'running'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'terminated'
  | 'timed-out'
  | 'paused';
type RunState =
  'scheduled' | 'started' | 'cancel-requested' | 'paused' | 'pause-requested';
const statusCodes: Record<Status, number> = {
  running: 1,
  completed: 2,
  failed: 3,
  canceled: 4,
  terminated: 5,
  'timed-out': 6,
  paused: 7,
};
const runStateCodes: Record<RunState, number> = {
  scheduled: 1,
  started: 2,
  'cancel-requested': 3,
  paused: 4,
  'pause-requested': 5,
};

export type Description = ReturnType<typeof describeActivity>;

/** The answer of `standalone-activity.describe`. */
export function describeActivity(options: {
  status: Status;
  runState?: RunState;
  attempt: number;
  observation?: Record<string, unknown>;
  lastFailure?: typeof failure;
  input?: object[];
}) {
  const { status, runState = 'scheduled', attempt } = options;
  return {
    runId,
    info: {
      status,
      statusCode: statusCodes[status],
      runState,
      runStateCode: runStateCodes[runState],
      attempt,
      observation: {
        activityId,
        runId,
        activityType: { name: 'resizeImage' },
        taskQueue: 'media',
        scheduleTime: stamp(clock.scheduled),
        scheduleToCloseTimeout: span(600),
        retryPolicy: policy,
        ...options.observation,
      },
    },
    input: options.input ?? [jsonPayload(inputValue)],
    ...(options.lastFailure === undefined
      ? {}
      : { lastFailure: options.lastFailure }),
    callbacks: [],
  };
}

/** The prototype's activity: two attempts failed, the third starts at the next instant. */
export const retrying = () =>
  describeActivity({
    status: 'running',
    runState: 'scheduled',
    attempt: 3,
    lastFailure: failure,
    observation: {
      lastAttemptCompleteTime: stamp(clock.secondFailure),
      nextAttemptScheduleTime: stamp(clock.next),
    },
  });

export const running = () =>
  describeActivity({
    status: 'running',
    runState: 'started',
    attempt: 2,
    lastFailure: failure,
    observation: {
      lastStartedTime: stamp(clock.secondFailure + 5_000),
      lastAttemptCompleteTime: stamp(clock.firstFailure),
    },
  });

export const completed = () =>
  describeActivity({
    status: 'completed',
    runState: 'started',
    attempt: 3,
    observation: {
      closeTime: stamp(clock.closed),
      executionDuration: { seconds: '1', nanos: 400_000_000 },
    },
  });

/** Succeeded on its first attempt, so there is no failed attempt to list. */
export const firstTry = () =>
  describeActivity({
    status: 'completed',
    runState: 'started',
    attempt: 1,
    observation: {
      closeTime: stamp(clock.closed),
      executionDuration: { seconds: '1', nanos: 400_000_000 },
    },
  });

/** Succeeded on its third attempt, after two failed, so the last failure is on record. */
export const completedAfterRetries = () =>
  describeActivity({
    status: 'completed',
    runState: 'started',
    attempt: 3,
    lastFailure: failure,
    observation: {
      closeTime: stamp(clock.closed),
      lastAttemptCompleteTime: stamp(clock.closed - 2_000),
      executionDuration: { seconds: '1', nanos: 400_000_000 },
    },
  });

export const failed = () =>
  describeActivity({
    status: 'failed',
    attempt: 5,
    lastFailure: failure,
    observation: {
      closeTime: stamp(clock.closed),
      lastAttemptCompleteTime: stamp(clock.closed),
    },
  });

export const pending = () => ({ state: 'pending' as const, runId });
export const done = (
  value: unknown = { url: 's3://media-uploads/resized/42.webp' },
) => ({
  state: 'completed' as const,
  runId,
  outcome: { type: 'success' as const, payloads: [jsonPayload(value)] },
});

export const digest = 'd'.repeat(64);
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

/**
 * Everything the page reads: the description, the result, and the host's verdict on each action.
 * `describe` and `result` are functions so a test can change what the next read answers.
 */
export function activityHandlers(
  options: {
    describe?: () => ReturnType<typeof describeActivity>;
    result?: StubHandlers[string];
    dispatch?: 'direct' | 'review-plan-required';
  } = {},
): StubHandlers {
  return {
    'connection.capabilities': capabilityHandler(
      options.dispatch ?? 'review-plan-required',
    ),
    'standalone-activity.describe': () => ({
      data: (options.describe ?? retrying)(),
    }),
    'standalone-activity.result':
      options.result ?? (() => ({ data: pending() })),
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

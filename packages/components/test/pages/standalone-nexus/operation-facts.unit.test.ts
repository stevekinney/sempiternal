import { describe, expect, test } from 'vitest';
import {
  callbackAddresses,
  endpointName,
  headline,
  historyEntries,
  operationPhase,
  serviceAndOperation,
} from '../../../src/pages/standalone-nexus/lib/operation-facts.js';
import type {
  OperationDescription,
  OperationInfo,
} from '../../../src/pages/standalone-nexus/operations.js';

const noon = new Date(2026, 10, 20, 12, 0, 0).getTime();
const local = (
  hours: number,
  minutes: number,
  day = 20,
  month = 10,
  year = 2026,
) => new Date(year, month, day, hours, minutes, 0).getTime();
const stamp = (milliseconds: number) => ({
  seconds: String(Math.floor(milliseconds / 1000)),
  nanos: 0,
});

function info(
  overrides: Partial<OperationInfo> & {
    observation?: Record<string, unknown>;
  } = {},
): OperationInfo {
  return {
    status: 'running',
    statusCode: 1,
    state: 'started',
    stateCode: 3,
    links: [],
    observation: {},
    ...overrides,
  } as OperationInfo;
}
const operation = (
  details: Partial<OperationInfo> & {
    observation?: Record<string, unknown>;
  } = {},
  extra: Partial<OperationDescription> = {},
): OperationDescription => ({
  runId: '7d2f1a90-3c54-4b8e-a1f6-92e0c5d4b318',
  info: info(details),
  completionCallbacks: [],
  ...extra,
});
const failure = (message: string) => ({
  message,
  info: { type: 'unspecified' as const },
});

describe('[standalone-nexus] phases', () => {
  test.each([
    [{ status: 'running', state: 'scheduled' }, 'scheduled'],
    [{ status: 'running', state: 'backing-off' }, 'backing-off'],
    [{ status: 'running', state: 'started' }, 'running'],
    [{ status: 'running', state: 'blocked' }, 'blocked'],
    [{ status: 'running', state: 'unspecified' }, 'unknown'],
    [{ status: 'completed' }, 'completed'],
    [{ status: 'failed' }, 'failed'],
    [{ status: 'canceled' }, 'canceled'],
    [{ status: 'terminated' }, 'terminated'],
    [{ status: 'timed-out' }, 'timed-out'],
    [{ status: 'unspecified' }, 'unknown'],
  ] as const)('%j is %s', (overrides, phase) => {
    expect(operationPhase(info(overrides as never))).toBe(phase);
  });
});

describe('[standalone-nexus] the focal value', () => {
  test('a completed operation states its duration, then its close time, then just that it completed', () => {
    const closed = { closeTime: stamp(local(21, 12)) };
    expect(
      headline(
        operation({
          status: 'completed',
          observation: {
            ...closed,
            executionDuration: { seconds: '1', nanos: 400_000_000 },
          },
        }),
        noon,
      ).value,
    ).toBe('Completed in 1.4 s');
    expect(
      headline(operation({ status: 'completed', observation: closed }), noon)
        .value,
    ).toBe('Completed at 9:12 PM');
    expect(headline(operation({ status: 'completed' }), noon).value).toBe(
      'Completed',
    );
  });

  test('a backing-off operation names its next attempt and keeps the last error as the caution', () => {
    const view = headline(
      operation(
        {
          state: 'backing-off',
          observation: {
            attempt: 2,
            nextAttemptScheduleTime: stamp(local(21, 34)),
          },
        },
        { lastAttemptFailure: failure('payments handler returned 503') },
      ),
      noon,
    );
    expect(view.value).toBe('The next attempt starts at 9:34 PM');
    expect(view.caveat).toBe('Last error: "payments handler returned 503"');
    expect(
      headline(
        operation({
          state: 'backing-off',
          observation: { nextAttemptScheduleTime: stamp(local(11, 0)) },
        }),
        noon,
      ).value,
    ).toBe('The next attempt was due at 11:00 AM');
    expect(
      headline(
        operation({ state: 'backing-off', observation: { attempt: 2 } }),
        noon,
      ).value,
    ).toBe('Retrying after attempt 2 failed');
  });

  test('a cancellation Temporal reports is part of the caution', () => {
    const view = headline(
      operation({
        cancellationInfo: {
          state: 'scheduled',
          stateCode: 1,
          attempt: 1,
          observation: {},
        },
      }),
      noon,
    );
    expect(view.caveat).toBe('Cancellation requested, not yet delivered');
  });

  test('a blocked operation gives the reason Temporal reported', () => {
    expect(
      headline(
        operation({
          state: 'blocked',
          observation: { blockedReason: 'the endpoint is paused' },
        }),
        noon,
      ).value,
    ).toBe('Blocked: the endpoint is paused');
  });

  test('closed operations say how they closed', () => {
    expect(headline(operation({ status: 'failed' }), noon).value).toBe(
      'Failed',
    );
    expect(headline(operation({ status: 'canceled' }), noon).value).toBe(
      'Canceled',
    );
    expect(headline(operation({ status: 'terminated' }), noon).value).toBe(
      'Terminated',
    );
    expect(
      headline(
        operation({
          status: 'timed-out',
          observation: { executionDuration: { seconds: '30' } },
        }),
        noon,
      ).value,
    ).toBe('Timed out after 30 s');
  });

  test('a failed operation names when it failed and leaves its error to the History and the Result card', () => {
    const view = headline(
      operation(
        {
          status: 'failed',
          observation: { closeTime: stamp(local(21, 14)) },
        },
        { lastAttemptFailure: failure('boom') },
      ),
      noon,
    );
    expect(view.value).toBe('Failed at 9:14 PM');
    expect(view.caveat).toBeUndefined();
  });
});

describe('[standalone-nexus] history and identity', () => {
  test('lists when it was scheduled, the attempt that failed and when it closed, and never a handler start', () => {
    const entries = historyEntries(
      operation(
        {
          status: 'failed',
          observation: {
            attempt: 3,
            scheduleTime: stamp(local(21, 12)),
            lastAttemptCompleteTime: stamp(local(21, 13)),
            closeTime: stamp(local(21, 14)),
          },
        },
        { lastAttemptFailure: failure('boom') },
      ),
    );
    expect(entries.map((entry) => entry.title)).toEqual([
      'Failed',
      'Attempt 3 failed: boom',
      'Scheduled',
    ]);
    expect(entries.map((entry) => entry.title).join(' ')).not.toContain(
      'started',
    );
  });

  test('the endpoint, service and operation come from the record and are absent when it has none', () => {
    expect(endpointName({ endpoint: 'payments' })).toBe('payments');
    expect(endpointName({})).toBeUndefined();
    expect(
      serviceAndOperation({ service: 'payments', operation: 'charge' }),
    ).toBe('payments.charge');
    expect(serviceAndOperation({ service: 'payments' })).toBe('payments');
    expect(serviceAndOperation({ operation: 'charge' })).toBe('charge');
    expect(serviceAndOperation({})).toBeUndefined();
  });

  test('an operation started directly has no callbacks, and one with callbacks lists their addresses', () => {
    expect(callbackAddresses([])).toEqual([]);
    expect(
      callbackAddresses([
        { callback: { nexus: { url: 'https://callbacks.internal/complete' } } },
        { callback: { internal: {} } },
      ]),
    ).toEqual([
      'https://callbacks.internal/complete',
      'A callback with no address',
    ]);
  });
});

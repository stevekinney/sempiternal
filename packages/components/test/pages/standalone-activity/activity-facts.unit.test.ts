import { describe, expect, test } from 'vitest';
import {
  activityPhase,
  attemptEntries,
  attemptsUsed,
  clockOrDate,
  dayAndTime,
  formatDuration,
  headline,
  maximumAttempts,
  retryPolicySentence,
  timeouts,
  wireMilliseconds,
  wireTimestamp,
} from '../../../src/pages/standalone-activity/lib/activity-facts.js';
import type {
  ActivityDescription,
  ActivityInfo,
} from '../../../src/pages/standalone-activity/operations.js';

const at = (iso: string) => {
  const milliseconds = Date.parse(iso);
  return {
    seconds: String(Math.floor(milliseconds / 1000)),
    nanos: (milliseconds % 1000) * 1_000_000,
  };
};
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
  overrides: Partial<ActivityInfo> & {
    observation?: Record<string, unknown>;
  } = {},
): ActivityInfo {
  return {
    status: 'running',
    statusCode: 1,
    runState: 'scheduled',
    runStateCode: 1,
    attempt: 1,
    observation: {},
    ...overrides,
  };
}
const describe_ = (
  details: Partial<ActivityInfo> & { observation?: Record<string, unknown> },
  extra: Partial<ActivityDescription> = {},
): ActivityDescription => ({
  runId: '0b1c5f3e-8a52-4c1e-9d7a-5f4a1b7c2e90',
  info: info(details),
  callbacks: [],
  ...extra,
});

describe('[standalone-activity] wire times', () => {
  test('reads seconds and nanos, tolerates a missing part, and treats the epoch as unset', () => {
    expect(wireMilliseconds({ seconds: '2', nanos: 500_000_000 })).toBe(2500);
    expect(wireMilliseconds({ seconds: '7' })).toBe(7000);
    expect(wireMilliseconds({ nanos: 1_000_000 })).toBe(1);
    expect(wireMilliseconds(undefined)).toBeUndefined();
    expect(wireMilliseconds('soon')).toBeUndefined();
    expect(wireMilliseconds({ seconds: 'abc' })).toBeUndefined();
    expect(wireTimestamp({})).toBeUndefined();
    expect(wireTimestamp(at('2026-11-20T21:33:10Z'))).toBe(
      Date.parse('2026-11-20T21:33:10Z'),
    );
  });

  test('formats a duration with its two largest units', () => {
    expect(formatDuration(400)).toBe('400 ms');
    expect(formatDuration(1400)).toBe('1.4 s');
    expect(formatDuration(8000)).toBe('8 s');
    expect(formatDuration(600_000)).toBe('10 min');
    expect(formatDuration(90_000)).toBe('1 min 30 s');
    expect(formatDuration(7_500_000)).toBe('2 h 5 min');
    expect(formatDuration(93_600_000)).toBe('1 d 2 h');
  });

  test('says a time of day today, with the date on another day, and with the year in another year', () => {
    expect(clockOrDate(local(21, 34), noon)).toBe('9:34 PM');
    expect(clockOrDate(local(21, 34, 29), noon)).toBe('Nov 29, 9:34 PM');
    expect(clockOrDate(local(21, 34, 5, 0, 2099), noon)).toBe(
      'Jan 5, 2099, 9:34 PM',
    );
    expect(dayAndTime(local(21, 31), noon)).toBe('Today at 9:31 PM');
    expect(dayAndTime(local(21, 31, 19), noon)).toBe('Nov 19 at 9:31 PM');
  });
});

describe('[standalone-activity] phases', () => {
  test.each([
    [{ status: 'running', runState: 'scheduled', attempt: 1 }, 'waiting'],
    [{ status: 'running', runState: 'scheduled', attempt: 3 }, 'retrying'],
    [{ status: 'running', runState: 'started', attempt: 3 }, 'running'],
    [{ status: 'running', runState: 'cancel-requested' }, 'cancel-requested'],
    [{ status: 'running', runState: 'pause-requested' }, 'pause-requested'],
    [{ status: 'running', runState: 'paused' }, 'paused'],
    [{ status: 'paused', runState: 'paused' }, 'paused'],
    [{ status: 'completed' }, 'completed'],
    [{ status: 'failed' }, 'failed'],
    [{ status: 'canceled' }, 'canceled'],
    [{ status: 'terminated' }, 'terminated'],
    [{ status: 'timed-out' }, 'timed-out'],
    [{ status: 'unspecified' }, 'unknown'],
  ] as const)('%j is %s', (overrides, phase) => {
    expect(activityPhase(info(overrides as never))).toBe(phase);
  });
});

describe('[standalone-activity] the focal value', () => {
  const policy = { maximumAttempts: 5 };
  const retrying = (
    next: number | undefined,
    failureMessage = 'image service returned 503',
  ) =>
    describe_(
      {
        attempt: 3,
        observation: {
          retryPolicy: policy,
          ...(next === undefined
            ? {}
            : { nextAttemptScheduleTime: stamp(next) }),
        },
      },
      {
        lastFailure: { message: failureMessage, info: { type: 'unspecified' } },
      },
    );

  test('a retrying activity names the attempt, the next attempt time and the last error', () => {
    const view = headline(retrying(local(21, 34)), noon);
    expect(view).toEqual({
      value: 'Attempt 3 of 5 starts at 9:34 PM',
      dot: 'warning',
      word: 'Retrying',
      caveat: 'Last error: "image service returned 503"',
    });
  });

  test('a next attempt that has passed is due, not upcoming, and one with no time waits for a worker', () => {
    expect(headline(retrying(local(11, 0)), noon).value).toBe(
      'Attempt 3 of 5 was due at 11:00 AM',
    );
    expect(headline(retrying(undefined), noon).value).toBe(
      'Attempt 3 of 5 is waiting for a worker',
    );
  });

  test('a policy with no limit says the attempt without "of"', () => {
    const view = headline(
      describe_({ attempt: 2, runState: 'started', observation: {} }),
      noon,
    );
    expect(view.value).toBe('Attempt 2 is running');
  });

  test('a completed activity states its duration, then its close time, then just that it completed', () => {
    const closed = { closeTime: stamp(local(21, 12)) };
    expect(
      headline(
        describe_({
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
      headline(describe_({ status: 'completed', observation: closed }), noon)
        .value,
    ).toBe('Completed at 9:12 PM');
    expect(headline(describe_({ status: 'completed' }), noon).value).toBe(
      'Completed',
    );
  });

  test('a failed activity counts its attempts and keeps the last error as the caution', () => {
    const view = headline(
      describe_(
        { status: 'failed', attempt: 5 },
        { lastFailure: { message: 'boom', info: { type: 'unspecified' } } },
      ),
      noon,
    );
    expect(view.value).toBe('Failed after 5 attempts');
    // The error is in the Attempts list and the Result card, so a closed activity's spotlight leaves it out.
    expect(view.caveat).toBeUndefined();
    expect(
      headline(describe_({ status: 'failed', attempt: 1 }), noon).value,
    ).toBe('Failed on the first attempt');
  });

  test('a canceled activity carries the reason Temporal recorded', () => {
    const view = headline(
      describe_({
        status: 'canceled',
        observation: { canceledReason: 'operator asked' },
      }),
      noon,
    );
    expect(view.caveat).toBe('Reason: "operator asked"');
  });

  test('a status Temporal did not report is said plainly', () => {
    expect(headline(describe_({ status: 'unspecified' }), noon).value).toBe(
      'Temporal did not report a status',
    );
  });
});

describe('[standalone-activity] attempts and policy', () => {
  test('an attempt that is retrying has used the ones before it, and a running one counts itself', () => {
    expect(attemptsUsed(info({ attempt: 3, runState: 'scheduled' }))).toBe(2);
    expect(attemptsUsed(info({ attempt: 3, runState: 'started' }))).toBe(3);
    expect(attemptsUsed(info({ attempt: 1, runState: 'scheduled' }))).toBe(0);
    expect(attemptsUsed(info({ status: 'failed', attempt: 5 }))).toBe(5);
  });

  test('the attempt limit is the policy maximum, and zero or missing means none', () => {
    expect(maximumAttempts({ retryPolicy: { maximumAttempts: 5 } })).toBe(5);
    expect(
      maximumAttempts({ retryPolicy: { maximumAttempts: 0 } }),
    ).toBeUndefined();
    expect(maximumAttempts({})).toBeUndefined();
  });

  test('the retry policy reads as one sentence', () => {
    expect(
      retryPolicySentence({
        retryPolicy: {
          initialInterval: { seconds: '1' },
          backoffCoefficient: 2,
          maximumInterval: { seconds: '100' },
          maximumAttempts: 5,
        },
      }),
    ).toBe('Up to 5 attempts, backoff doubling from 1 s');
    expect(
      retryPolicySentence({
        retryPolicy: {
          initialInterval: { seconds: '2' },
          backoffCoefficient: 3,
          maximumInterval: { seconds: '60' },
        },
      }),
    ).toBe(
      'No attempt limit, backoff growing by 3× from 2 s, at most 1 min apart',
    );
    expect(retryPolicySentence({})).toBeUndefined();
  });

  test('only the timeouts that are set are listed', () => {
    expect(
      timeouts({
        scheduleToCloseTimeout: { seconds: '600' },
        heartbeatTimeout: { seconds: '0' },
        startToCloseTimeout: { seconds: '20' },
      }),
    ).toEqual([
      { term: 'Schedule-to-close timeout', value: '10 min' },
      { term: 'Start-to-close timeout', value: '20 s' },
    ]);
  });

  test('the attempts Temporal still reports are the last failure and the attempt that started, newest first', () => {
    const entries = attemptEntries(
      describe_(
        {
          attempt: 3,
          runState: 'started',
          observation: {
            lastAttemptCompleteTime: stamp(local(21, 33)),
            lastStartedTime: stamp(local(21, 35)),
          },
        },
        { lastFailure: { message: 'boom', info: { type: 'unspecified' } } },
      ),
    );
    expect(entries.map((entry) => entry.title)).toEqual([
      'Attempt 3 started',
      'Attempt 2 failed: boom',
    ]);
    expect(entries.map((entry) => [entry.id, entry.attempt])).toEqual([
      ['started', 3],
      ['failed', 2],
    ]);
    expect(attemptEntries(describe_({}))).toEqual([]);
  });

  test('a completed activity numbers its kept failure as the attempt before the one that succeeded', () => {
    const entries = attemptEntries(
      describe_(
        {
          status: 'completed',
          attempt: 2,
          observation: { lastAttemptCompleteTime: stamp(local(21, 33)) },
        },
        { lastFailure: { message: 'boom', info: { type: 'unspecified' } } },
      ),
    );
    expect(entries.map((entry) => entry.title)).toEqual([
      'Attempt 1 failed: boom',
    ]);
    expect(entries.map((entry) => entry.attempt)).toEqual([1]);
  });
});

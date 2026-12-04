import { describe, expect, test } from 'vitest';
import {
  failedStreak,
  listedFacts,
  millisecondsOf,
  utcStamp,
  whenText,
} from '../../../src/pages/schedules/lib/schedule-facts.js';

const second = (iso: string) => ({
  seconds: String(Date.parse(iso) / 1000),
  nanos: 0,
});

describe('times', () => {
  test('a Temporal time reads as milliseconds, and nothing else does', () => {
    expect(millisecondsOf({ seconds: '10', nanos: 500_000_000 })).toBe(10_500);
    expect(millisecondsOf({ seconds: 7 })).toBe(7000);
    expect(millisecondsOf('10')).toBeUndefined();
    expect(millisecondsOf(undefined)).toBeUndefined();
    expect(millisecondsOf({ nanos: 1 })).toBeUndefined();
  });

  test('every time on the page is one format in UTC', () => {
    expect(utcStamp(Date.parse('2026-11-21T02:00:00Z'))).toBe(
      'Nov 21, 02:00 UTC',
    );
    expect(utcStamp(Date.parse('2026-01-05T09:07:00Z'), false)).toBe(
      'Jan 5, 09:07',
    );
  });
});

describe('when a schedule starts', () => {
  const calendar = (fields: Record<string, unknown>) => ({
    structuredCalendar: [fields],
  });
  test('an interval reads in words', () => {
    expect(whenText({ interval: [{ interval: { seconds: '3600' } }] })).toBe(
      'Every hour',
    );
    expect(whenText({ interval: [{ interval: { seconds: '900' } }] })).toBe(
      'Every 15 minutes',
    );
    expect(
      whenText({
        interval: [
          { interval: { seconds: '86400' } },
          { interval: { seconds: '60' } },
        ],
      }),
    ).toBe('Every day and 1 more');
  });

  test('a cron string reads as written, with a zone when it is not UTC', () => {
    expect(whenText({ cronString: ['0 2 * * *'] })).toBe('Cron 0 2 * * *');
    expect(whenText({ cronString: ['0 2 * * *'] }, 'America/Denver')).toBe(
      'Cron 0 2 * * * (America/Denver)',
    );
  });

  test('a calendar that is one time of day reads as daily, hourly, monthly or quarterly', () => {
    expect(
      whenText(
        calendar({
          minute: [{ start: 0 }],
          hour: [{ start: 2 }],
          dayOfMonth: [{ start: 1, end: 31 }],
          month: [{ start: 1, end: 12 }],
          dayOfWeek: [{ start: 0, end: 6 }],
        }),
      ),
    ).toBe('Daily at 02:00 UTC');
    expect(
      whenText(
        calendar({ minute: [{ start: 15 }], hour: [{ start: 0, end: 23 }] }),
      ),
    ).toBe('Hourly at :15');
    expect(
      whenText(
        calendar({
          minute: [{ start: 30 }],
          hour: [{ start: 9 }],
          dayOfMonth: [{ start: 5 }],
        }),
      ),
    ).toBe('Monthly on day 5 at 09:30 UTC');
    expect(
      whenText(
        calendar({
          hour: [{ start: 9 }],
          dayOfMonth: [{ start: 1 }],
          month: [{ start: 1 }, { start: 4 }, { start: 7 }, { start: 10 }],
        }),
      ),
    ).toBe('Quarterly on day 1 at 09:00 UTC');
  });

  test('a calendar this does not recognise is called a calendar, and an unreported spec is said not to be reported', () => {
    expect(
      whenText(
        calendar({
          hour: [{ start: 9 }, { start: 17 }],
          dayOfWeek: [{ start: 1, end: 5 }],
        }),
      ),
    ).toBe('On a calendar');
    expect(whenText(undefined)).toBe('Not reported');
    expect(whenText({})).toBe('Not reported');
  });
});

describe('a listed schedule', () => {
  const entry = (
    paused: boolean,
    statuses: (number | string)[],
    future?: string,
  ) => ({
    scheduleId: 'nightly',
    paused,
    notes: '',
    observation: {
      info: {
        spec: { interval: [{ interval: { seconds: '3600' } }] },
        recentActions: statuses.map((status, index) => ({
          actualTime: second(`2026-11-1${index + 1}T02:00:00Z`),
          startWorkflowStatus: status,
        })),
        futureActionTimes: future === undefined ? [] : [second(future)],
      },
    },
  });

  test('reads its last result from the newest action and its next from the first future time', () => {
    const facts = listedFacts(entry(false, [2, 3], '2026-11-21T02:00:00Z'));
    expect(facts.lastResult).toBe('Failed');
    expect(facts.nextAt).toBe(Date.parse('2026-11-21T02:00:00Z'));
    expect(facts.state).toBe('Failing');
    expect(facts.when).toBe('Every hour');
  });

  test('an active schedule whose newest run completed stays Active, and a paused one stays Paused however its last run ended', () => {
    expect(listedFacts(entry(false, [3, 2])).state).toBe('Active');
    expect(listedFacts(entry(true, [2, 3])).state).toBe('Paused');
  });

  test('a run still open does not hide the failures behind it, and does not count as one', () => {
    // The later the entry, the newer the run: the last status here is the newest.
    expect(listedFacts(entry(false, [3, 1])).state).toBe('Failing');
    expect(listedFacts(entry(false, [2, 1])).state).toBe('Active');
    expect(listedFacts(entry(false, [3, 1])).lastResult).toBe('Running');
  });

  test('a paused schedule has no next run, whatever it lists', () => {
    const facts = listedFacts(entry(true, [2], '2026-11-21T02:00:00Z'));
    expect(facts.state).toBe('Paused');
    expect(facts.nextAt).toBeUndefined();
  });

  test('a status that is a name reads as the same word as its number', () => {
    expect(
      listedFacts(entry(false, ['WORKFLOW_EXECUTION_STATUS_TIMED_OUT']))
        .lastResult,
    ).toBe('Timed out');
  });

  test('a schedule that has never run has no last result', () => {
    expect(listedFacts(entry(false, [])).lastResult).toBeUndefined();
  });
});

describe('a failing streak', () => {
  const run = (failed: boolean) => ({
    workflowId: 'a',
    runId: 'b',
    at: 0,
    due: 0,
    result: failed ? 'Failed' : 'Completed',
    failed,
  });
  test('counts the newest runs that ended badly, in a row', () => {
    expect(failedStreak([run(true), run(true), run(false), run(true)])).toBe(2);
    expect(failedStreak([run(false), run(true)])).toBe(0);
    expect(failedStreak([])).toBe(0);
  });
  test('looks past running and paused runs even when their starts overlap closed runs', () => {
    const running = { ...run(false), result: 'Running' };
    const paused = { ...run(false), result: 'Paused' };
    expect(
      failedStreak([paused, run(true), running, run(true), run(false)]),
    ).toBe(2);
    expect(failedStreak([running, run(false), run(true)])).toBe(0);
  });
});

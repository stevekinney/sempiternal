import { describe, expect, test } from 'vitest';
import {
  attentionHeadline,
  attentionRows,
  failedRunWindows,
} from '../../../src/pages/attention/lib/attention-model.js';
import {
  batchFinding,
  queueFinding,
  queuesOfRuns,
  rampFinding,
  recentScheduleRuns,
  scheduleFinding,
} from '../../../src/pages/attention/lib/findings.js';
import {
  ageText,
  windowText,
} from '../../../src/pages/attention/lib/time-text.js';

const now = Date.UTC(2026, 10, 20, 21, 45);
const at = (secondsBefore: number) => ({
  seconds: String(Math.floor(now / 1000) - secondsBefore),
  nanos: 0,
});

describe('attention rows', () => {
  test('a source with nothing to say draws no row, and the headline counts the rows drawn', () => {
    const rows = attentionRows({
      failedRuns: { current: 0, previous: 3 },
      queues: [],
      schedules: [],
      deployments: [],
      batches: [],
      now,
    });
    expect(rows).toEqual([]);
    const some = attentionRows({
      failedRuns: { current: 1, previous: 0 },
      batches: [{ jobId: 'one' }],
      now,
    });
    expect(attentionHeadline(some)).toBe('2 things need you');
    expect(attentionHeadline(some.slice(0, 1))).toBe('1 thing needs you');
  });

  test('the failed runs row follows its two counts', () => {
    const row = (current: number, previous: number) =>
      attentionRows({ failedRuns: { current, previous }, now })[0];
    expect(row(9, 2)?.toneLabel).toBe('Up from 2 the day before');
    expect(row(2, 9)?.toneLabel).toBe('Down from 9 the day before');
    expect(row(4, 4)?.toneLabel).toBe('The same as the day before');
    expect(row(1234, 0)?.title).toEqual([
      '1,234 runs ',
      { status: 'Failed' },
      ' in the last day',
    ]);
  });

  test('the Visibility age comes from when the count was read', () => {
    const row = (age: number) =>
      attentionRows({
        failedRuns: { current: 1, previous: 0 },
        failedRunsReadAt: now - age,
        now,
      })[0];
    expect(row(2 * 60_000)?.trailing).toBe('Visibility, 2 min');
    expect(row(3 * 3_600_000)?.trailing).toBe('Visibility, 3 hr');
  });

  test('the failed runs windows are the last day and the day before it, not overlapping', () => {
    const { current, previous } = failedRunWindows(now);
    expect(current).toContain('StartTime > "2026-11-19T21:45:00Z"');
    expect(previous).toContain('StartTime > "2026-11-18T21:45:00Z"');
    expect(previous).toContain('StartTime <= "2026-11-19T21:45:00Z"');
  });

  test('ages and windows are worded for a row edge', () => {
    expect(ageText(10_000)).toBe('Just now');
    expect(ageText(-5000)).toBe('Just now');
    expect(ageText(90 * 60_000)).toBe('1 hr');
    expect(ageText(3 * 86_400_000)).toBe('3 days');
    expect(windowText(86_400)).toBe('the last day');
    expect(windowText(604_800)).toBe('the last 7 days');
    expect(windowText(undefined)).toBe('no window');
  });
});

describe('findings', () => {
  test('a queue is stuck only with a backlog and no pollers', () => {
    expect(queueFinding('a', { pollers: 0, backlog: 5 })?.backlog).toBe(5);
    expect(queueFinding('a', { pollers: 1, backlog: 5 })).toBeUndefined();
    expect(queueFinding('a', { pollers: 0, backlog: 0 })).toBeUndefined();
    expect(
      queueFinding('a', {
        pollers: 0,
        backlog: 2,
        backlogAge: { seconds: '90', nanos: 0 },
      })?.backlogAgeMilliseconds,
    ).toBe(90_000);
  });

  test('queues are the distinct ones the open runs sit on', () => {
    expect(
      queuesOfRuns([
        { observation: { taskQueue: 'b' } },
        { observation: { taskQueue: 'a' } },
        { observation: { taskQueue: 'b' } },
        { observation: {} },
        { observation: { taskQueue: '' } },
      ]),
    ).toEqual(['b', 'a']);
  });

  test('a schedule fails when each of its last two runs ended badly, newest first', () => {
    const observation = {
      info: {
        recentActions: [
          { actualTime: at(3 * 86_400), startWorkflowStatus: 2 },
          { actualTime: at(2 * 86_400), startWorkflowStatus: 3 },
          { actualTime: at(86_400), startWorkflowStatus: 7 },
        ],
      },
    };
    const runs = recentScheduleRuns(observation);
    expect(runs.map((run) => run.statusCode)).toEqual([7, 3, 2]);
    expect(scheduleFinding('nightly', runs)?.lastActionAt).toBe(
      Number(at(86_400).seconds) * 1000,
    );
    expect(scheduleFinding('nightly', runs.slice(1))).toBeUndefined();
    expect(scheduleFinding('nightly', runs.slice(0, 1))).toBeUndefined();
    expect(recentScheduleRuns({})).toEqual([]);
  });

  test('without times the listing order is reversed so the newest comes first', () => {
    const runs = recentScheduleRuns({
      info: {
        recentActions: [{ startWorkflowStatus: 2 }, { startWorkflowStatus: 3 }],
      },
    });
    expect(runs.map((run) => run.statusCode)).toEqual([3, 2]);
  });

  test('a deployment is a finding only while it ramps', () => {
    const routing = (ramp: unknown) =>
      ({ routing: { ramp, updatedAt: at(2400) }, name: 'orders' }) as never;
    expect(rampFinding(routing({ type: 'inactive' }))).toBeUndefined();
    expect(
      rampFinding(
        routing({
          type: 'active',
          percentage: 25,
          target: {
            type: 'version',
            deployment: 'orders',
            buildId: '2026.11.20',
          },
        }),
      ),
    ).toMatchObject({
      deployment: 'orders',
      target: '2026.11.20',
      buildId: '2026.11.20',
      percentage: 25,
    });
    expect(
      rampFinding(
        routing({
          type: 'active',
          percentage: 25,
          target: { type: 'unversioned' },
        }),
      )?.buildId,
    ).toBeUndefined();
  });

  test('a ramping deployment links to its version when the target is a build, and to the list otherwise', () => {
    const target = (
      ramps: Parameters<typeof attentionRows>[0]['deployments'],
    ) => attentionRows({ deployments: ramps, now })[0]?.target;
    expect(
      target([
        { deployment: 'orders', target: '1', buildId: '1', percentage: 25 },
      ]),
    ).toEqual({ page: 'deployments', deploymentName: 'orders', buildId: '1' });
    expect(
      target([
        {
          deployment: 'orders',
          target: 'the unversioned workers',
          percentage: 25,
        },
      ]),
    ).toEqual({ page: 'deployment-list' });
    expect(
      target([
        { deployment: 'a', target: '1', buildId: '1', percentage: 5 },
        { deployment: 'b', target: '2', buildId: '2', percentage: 5 },
      ]),
    ).toEqual({ page: 'deployment-list' });
  });

  test('a batch carries its progress only when both counts are numbers', () => {
    expect(
      batchFinding({ jobId: 'a' }, { complete: '40', total: '60' }),
    ).toMatchObject({
      done: 40,
      total: 60,
    });
    expect(
      batchFinding(
        { jobId: 'a' },
        { complete: '40', failed: '5', total: '60' },
      ),
    ).toMatchObject({ done: 45, total: 60 });
    expect(
      batchFinding({ jobId: 'a' }, { complete: 'x', total: '60' }),
    ).toEqual({ jobId: 'a' });
  });
});

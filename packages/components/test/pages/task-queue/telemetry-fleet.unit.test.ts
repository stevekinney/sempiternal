import { describe, expect, test } from 'vitest';
import {
  classifyApply,
  classifyPrepare,
  maximumReplicas,
  replicaProblem,
} from '../../../src/pages/task-queue/lib/fleet.js';
import {
  longestWindowSeconds,
  telemetryRows,
  telemetryWindow,
  windowOptions,
} from '../../../src/pages/task-queue/lib/telemetry.js';

describe('the telemetry window', () => {
  test('never reaches back more than 60 seconds, whatever was asked for', () => {
    expect(telemetryWindow(100_000, 30)).toEqual({ from: 70_000, to: 100_000 });
    expect(telemetryWindow(100_000, 60)).toEqual({ from: 40_000, to: 100_000 });
    const long = telemetryWindow(500_000, 3600);
    expect(long.to - long.from).toBe(60_000);
    expect(telemetryWindow(10_000, 60).from).toBe(0);
    expect(longestWindowSeconds).toBe(60);
  });

  test('the options offered end at 60 seconds', () => {
    expect(
      Math.max(...windowOptions.map((option) => Number(option.value))),
    ).toBe(60);
  });
});

describe('the telemetry rows', () => {
  const metrics = {
    source: 'Metrics source',
    observedAt: 0,
    availableSlots: 0,
    usedSlots: 20,
    cpuUtilization: 0.93,
    downstreamLatencyP95Ms: 1840,
    limits: { cpuUtilization: 0.85, downstreamLatencyP95Ms: 1500 },
  };
  test('a measure the source gave is judged against the host limit, and one it did not give says so', () => {
    const rows = Object.fromEntries(
      telemetryRows(metrics).map((row) => [row.id, row]),
    );
    expect(rows.slots?.verdict.text).toBe('Every slot is in use');
    expect(rows.cpu?.verdict.text).toBe('At or above the limit');
    expect(rows.downstream?.verdict.text).toBe('Above the limit');
    expect(rows.memory?.value).toBe('Not reported by this source');
    expect(rows.memory?.verdict.text).toBe('The host set no limit');
  });

  test('a missing count is never read as zero slots', () => {
    const { availableSlots: _gone, ...partial } = metrics;
    const slots = telemetryRows(partial).find((row) => row.id === 'slots');
    expect(slots?.verdict.text).toBe('Cannot tell, one count is missing');
  });
});

describe('a replica count', () => {
  test('is a whole number from 0 to 10,000', () => {
    for (const good of [0, 1, 9, maximumReplicas])
      expect(replicaProblem(good)).toBeUndefined();
    for (const bad of [-1, 10_001, 2.5, Number.NaN])
      expect(replicaProblem(bad)).toMatch(/0 to 10,000/);
    expect(replicaProblem(null)).toBeUndefined();
  });
});

describe('a refused fleet request', () => {
  const error = (code: string, message: string, outcome = 'not-dispatched') =>
    ({
      code,
      message,
      outcome,
      operationId: 'x',
      retry: 'do-not-retry',
    }) as never;
  test('prepare is forbidden, unavailable or otherwise refused', () => {
    expect(classifyPrepare(error('FORBIDDEN', ''))).toBe('forbidden');
    expect(classifyPrepare(error('UNAVAILABLE', ''))).toBe('unavailable');
    expect(classifyPrepare(error('INTERNAL', ''))).toBe('other');
  });

  test('apply tells an invalid, an expired and a changed plan apart, and none was sent', () => {
    expect(classifyApply(error('INVALID_INPUT', 'invalid')).title).toMatch(
      /invalid or has been modified/,
    );
    expect(
      classifyApply(error('CONFLICT', 'The worker fleet plan has expired.'))
        .title,
    ).toMatch(/expired/);
    expect(
      classifyApply(error('CONFLICT', 'The worker fleet changed before apply.'))
        .title,
    ).toMatch(/changed before apply/);
    for (const message of ['invalid', 'The worker fleet plan has expired.'])
      expect(classifyApply(error('CONFLICT', message)).sent).toBe(false);
  });

  test('a failure after dispatch is unknown, never a plain failure', () => {
    const failure = classifyApply(
      error('UNKNOWN_OUTCOME', 'host failed', 'unknown'),
    );
    expect(failure.sent).toBe(true);
    expect(failure.again).toMatch(/Check the fleet/);
  });
});

import { describe, expect, test } from 'vitest';
import {
  defaultInterval,
  diagnosisRequest,
  diagnosisTimeout,
  findingCodes,
  findingCounts,
  findingTitle,
  findingTone,
  intervalProblem,
  orderedFindings,
} from '../../../src/pages/task-queue/lib/diagnosis.js';
import type { DiagnosisRow } from '../../../src/pages/task-queue/operations.js';

const finding = (code: DiagnosisRow['findings'][number]['code']) => ({
  code,
  summary: code,
  evidence: [{ sample: 0, section: 'statistics' as const }],
});
const row = (...codes: Parameters<typeof finding>[0][]) =>
  ({ findings: codes.map(finding) }) as unknown as DiagnosisRow;

describe('the interval between two samples', () => {
  test('a snapshot has none to check', () => {
    expect(intervalProblem('snapshot', null)).toBeUndefined();
    expect(intervalProblem('snapshot', 5)).toBeUndefined();
  });

  test('two samples take a whole number from 100 to 10,000 milliseconds', () => {
    for (const good of [100, 1000, 10_000])
      expect(intervalProblem('two', good)).toBeUndefined();
    for (const bad of [99, 0, -100, 10_001, 2500.5, Number.NaN])
      expect(intervalProblem('two', bad)).toMatch(/100 to 10,000/);
    expect(intervalProblem('two', null)).toMatch(/Enter the time/);
    expect(defaultInterval).toBeGreaterThanOrEqual(100);
  });

  test('the request waits as long as the gap needs, and no longer than the gateway allows', () => {
    expect(diagnosisTimeout(0)).toBe(30_000);
    expect(diagnosisTimeout(10_000)).toBe(40_000);
    expect(diagnosisTimeout(100_000)).toBe(60_000);
  });
});

describe('the request', () => {
  const base = {
    connectionId: 'local',
    namespace: 'default',
    taskQueue: 'orders',
  };
  test('the queue is named without a task type, and one task type names it', () => {
    expect(
      diagnosisRequest({
        ...base,
        selection: 'activity',
        sampling: 'snapshot',
        interval: 1000,
      }),
    ).toEqual({
      queue: {
        kind: 'task-queue',
        connectionId: 'local',
        namespace: 'default',
        taskQueue: 'orders',
      },
      taskType: 'activity',
      sampleIntervalMs: 0,
    });
  });

  test('both task types leave the task type out, and two samples send their interval', () => {
    const request = diagnosisRequest({
      ...base,
      selection: 'both',
      sampling: 'two',
      interval: 250,
    });
    expect(request).not.toHaveProperty('taskType');
    expect(request.sampleIntervalMs).toBe(250);
  });
});

describe('the findings', () => {
  test('each of the ten finding codes has a title and a tone', () => {
    expect(findingCodes).toHaveLength(10);
    for (const code of findingCodes) {
      expect(findingTitle[code]).toBeTruthy();
      expect(['danger', 'warning', 'neutral']).toContain(findingTone[code]);
    }
  });

  test('the ones that need action come first, each group in the order given', () => {
    const ordered = orderedFindings(
      row(
        'rate-limit-configured',
        'backlog-growing',
        'no-recent-pollers',
        'backlog-aging',
      ),
    ).map((item) => item.code);
    expect(ordered).toEqual([
      'no-recent-pollers',
      'backlog-growing',
      'backlog-aging',
      'rate-limit-configured',
    ]);
  });

  test('the counts say how many to act on and how many are for context', () => {
    expect(
      findingCounts(
        row('no-recent-pollers', 'backlog-growing', 'rate-limit-configured'),
      ),
    ).toBe('2 findings to investigate, 1 informational finding');
    expect(findingCounts(row('insufficient-evidence'))).toBe(
      '1 informational finding',
    );
    expect(findingCounts(row())).toBe('No findings');
  });
});

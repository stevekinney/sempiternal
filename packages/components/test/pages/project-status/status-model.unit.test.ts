import { describe, expect, test } from 'vitest';
import {
  closedText,
  codeSentence,
  headline,
  snapshotTone,
  queueFindings,
  spanText,
  statusWord,
  tally,
} from '../../../src/pages/project-status/lib/status-model.js';

describe('project status model', () => {
  test('children are tallied by state and the headline counts the answered ones', () => {
    const counts = tally([
      { state: 'observed' },
      { state: 'observed' },
      { state: 'unavailable' },
      { state: 'host-configuration-required' },
    ]);
    expect(counts).toEqual({ total: 4, answered: 2, needsHost: 1, failed: 1 });
    expect(headline(counts.answered, counts.total)).toBe(
      '2 of 4 reads answered',
    );
    expect(tally([])).toEqual({
      total: 0,
      answered: 0,
      needsHost: 0,
      failed: 0,
    });
  });

  test('each child code has its own sentence and a missing code still reads', () => {
    expect(codeSentence('FORBIDDEN')).toBe(
      'This connection is not allowed to read it',
    );
    expect(codeSentence('NOT_FOUND')).toBe('The server does not know this run');
    expect(codeSentence('DEADLINE_EXCEEDED')).toBe('The read ran out of time');
    expect(codeSentence(undefined)).toBe('The read failed');
    expect(codeSentence('SOMETHING_NEW')).toBe('The read failed');
  });

  test('statuses read as sentence-case words and spans as quiet numbers', () => {
    expect(statusWord('continued-as-new')).toBe('Continued as new');
    expect(statusWord('completed')).toBe('Completed');
    expect(spanText(3000)).toBe('3 s');
    expect(spanText(14 * 60_000)).toBe('14 min');
    expect(spanText(2 * 3_600_000)).toBe('2 hr');
  });

  test('a queue diagnosis reads its backlog and pollers only when reported', () => {
    const sample = (reported: boolean) => ({
      statistics: reported
        ? {
            state: 'reported' as const,
            data: {
              approximateBacklogCount: '1240',
              approximateBacklogAge: { seconds: '840', nanos: 0 },
            },
          }
        : { state: 'unreported' as const },
      pollers: reported
        ? { state: 'reported' as const, data: { count: 0 } }
        : { state: 'unreported' as const },
    });
    expect(
      queueFindings({ summary: 's', rows: [{ samples: [sample(true)] }] }),
    ).toEqual({
      summary: 's',
      pollers: 0,
      backlog: '1,240 waiting, oldest 14 min',
    });
    expect(
      queueFindings({ summary: 's', rows: [{ samples: [sample(false)] }] }),
    ).toEqual({
      summary: 's',
      pollers: undefined,
      backlog: undefined,
    });
  });

  test('a run that has not closed says it is still open', () => {
    expect(closedText(undefined)).toBe('still open');
    expect(closedText({ seconds: '1795600060', nanos: 0 })).toMatch(
      /^closed \d{1,2}:\d{2}:\d{2} [AP]M$/,
    );
  });

  test('the snapshot reads danger when nothing answered, warning when something failed, neutral when only host configuration is missing', () => {
    const counts = (answered: number, failed: number, needsHost: number) => ({
      total: answered + failed + needsHost,
      answered,
      failed,
      needsHost,
    });
    expect(snapshotTone(counts(9, 0, 0), false)).toBe('online');
    expect(snapshotTone(counts(6, 3, 0), false)).toBe('warning');
    expect(snapshotTone(counts(9, 0, 0), true)).toBe('warning');
    expect(snapshotTone(counts(8, 0, 1), false)).toBe('neutral');
    expect(snapshotTone(counts(0, 9, 0), false)).toBe('danger');
  });
});

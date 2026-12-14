import { describe, expect, test } from 'vitest';
import {
  closedText,
  connectionVerdict,
  codeSentence,
  codeSentenceMany,
  foundSegments,
  sharedFailureCode,
  snapshotLabel,
  headline,
  snapshotTone,
  queueFindings,
  spanText,
  statusWord,
  tally,
} from '../../../src/pages/project-status/lib/status-model.js';

describe('project status model', () => {
  test('the connection verdict is said from the checks that reported', () => {
    const check = (label: string, status: 'pass' | 'fail' | 'skip') => ({
      label,
      status,
    });
    expect(
      connectionVerdict([check('TLS', 'pass'), check('Codec', 'pass')]),
    ).toBe('All 2 checks passed.');
    expect(connectionVerdict([check('TLS', 'pass')])).toBe(
      'The one check passed.',
    );
    expect(
      connectionVerdict([check('TLS', 'pass'), check('Codec', 'skip')]),
    ).toBe('The one check that ran passed, 1 skipped.');
    expect(
      connectionVerdict([
        check('TLS', 'fail'),
        check('Authentication', 'fail'),
        check('Codec', 'pass'),
      ]),
    ).toBe('2 checks failed: TLS, Authentication. 1 passed.');
    expect(
      connectionVerdict([check('TLS', 'fail'), check('Codec', 'skip')]),
    ).toBe('1 check failed: TLS. 1 skipped, not failed.');
    expect(
      connectionVerdict([check('TLS', 'skip'), check('Codec', 'skip')]),
    ).toBe('No check ran. 2 were skipped.');
    expect(
      connectionVerdict([check('TLS', 'pass'), check('Codec', 'skip')], false),
    ).toBe(
      'Doctor reported a problem without naming a failed check. 1 passed, 1 skipped, not failed.',
    );
    expect(connectionVerdict([])).toBe(
      'Doctor answered without reporting a check.',
    );
  });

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
      counts: [
        {
          taskType: undefined,
          pollers: 0,
          backlog: '1,240 waiting, oldest 14 min',
        },
      ],
    });
    expect(
      queueFindings({ summary: 's', rows: [{ samples: [sample(false)] }] }),
    ).toEqual({
      summary: 's',
      counts: [{ taskType: undefined, pollers: undefined, backlog: undefined }],
    });
  });

  test('each task type reports its own pollers and backlog, so a zero, a count and an unreported count stay apart', () => {
    const sample = (pollers?: number, backlog?: string) => ({
      statistics:
        backlog === undefined
          ? { state: 'unreported' as const }
          : {
              state: 'reported' as const,
              data: { approximateBacklogCount: backlog },
            },
      pollers:
        pollers === undefined
          ? { state: 'unavailable' as const }
          : { state: 'reported' as const, data: { count: pollers } },
    });
    const { counts } = queueFindings({
      summary: 's',
      rows: [
        { queue: { taskType: 'workflow' }, samples: [sample(1, '12')] },
        { queue: { taskType: 'activity' }, samples: [sample(0)] },
        { queue: { taskType: 'nexus' }, samples: [sample()] },
      ],
    });
    expect(counts).toEqual([
      { taskType: 'workflow', pollers: 1, backlog: '12 waiting' },
      { taskType: 'activity', pollers: 0, backlog: undefined },
      { taskType: 'nexus', pollers: undefined, backlog: undefined },
    ]);
  });

  test('the queue summary is worded from the rows: one shared sentence once, differing ones by task type, and an empty queue has no age', () => {
    const row = (taskType: 'workflow' | 'activity', summary: string) => ({
      queue: { taskType },
      findings: [{ summary }],
      samples: [
        {
          statistics: {
            state: 'reported' as const,
            data: {
              approximateBacklogCount: '0',
              approximateBacklogAge: { seconds: '0', nanos: 0 },
            },
          },
          pollers: { state: 'unreported' as const },
        },
      ],
    });
    const same = queueFindings({
      summary: 'workflow: Fine. activity: Fine.',
      rows: [row('workflow', 'Fine.'), row('activity', 'Fine.')],
    });
    expect(same.summary).toBe('Fine.');
    expect(same.counts.map((entry) => entry.backlog)).toEqual([
      '0 waiting',
      '0 waiting',
    ]);
    expect(
      queueFindings({
        summary: 'x',
        rows: [row('workflow', 'Fine.'), row('activity', 'No pollers.')],
      }).summary,
    ).toBe('Workflow: Fine. Activity: No pollers.');
  });

  test('a run that has not closed says nothing, because its status badge says it is open', () => {
    expect(closedText(undefined)).toBeUndefined();
    const closeTime = { seconds: '1795600060', nanos: 0 };
    expect(closedText(closeTime, 1795600060 * 1000)).toMatch(
      /^closed \d{1,2}:\d{2}:\d{2} [AP]M$/,
    );
    expect(closedText(closeTime, 1795600060 * 1000 + 3 * 86_400_000)).toMatch(
      /^closed [A-Z][a-z]{2} \d{1,2}, \d{1,2}:\d{2}:\d{2} [AP]M$/,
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

  test('an address and the namespace a line names are identifiers, and prose around them is not', () => {
    expect(
      foundSegments('Connected to 127.0.0.1:7233 in 4 ms', 'default'),
    ).toEqual([
      { text: 'Connected to ', identifier: false },
      { text: '127.0.0.1:7233', identifier: true },
      { text: ' in 4 ms', identifier: false },
    ]);
    expect(foundSegments('Read namespace default', 'default')).toEqual([
      { text: 'Read namespace ', identifier: false },
      { text: 'default', identifier: true },
    ]);
    expect(
      foundSegments('Dialled temporal.example.com:7233.', 'default'),
    ).toEqual([
      { text: 'Dialled ', identifier: false },
      { text: 'temporal.example.com:7233', identifier: true },
      { text: '.', identifier: false },
    ]);
    // The word alone, with no `namespace` before it, is prose.
    expect(foundSegments('Used by default.', 'default')).toEqual([
      { text: 'Used by default.', identifier: false },
    ]);
    expect(foundSegments('Nothing here.', 'default')).toEqual([
      { text: 'Nothing here.', identifier: false },
    ]);
  });

  test('a table says one failure once only when two or more rows failed with the same code', () => {
    const failed = (code: string) => ({ observed: false, code });
    const answered = { observed: true, code: '' };
    expect(sharedFailureCode([failed('NOT_FOUND'), failed('NOT_FOUND')])).toBe(
      'NOT_FOUND',
    );
    expect(sharedFailureCode([failed('NOT_FOUND')])).toBeUndefined();
    expect(
      sharedFailureCode([failed('NOT_FOUND'), failed('UNAVAILABLE')]),
    ).toBeUndefined();
    expect(sharedFailureCode([failed('NOT_FOUND'), answered])).toBeUndefined();
    expect(sharedFailureCode([answered, failed('NOT_FOUND')])).toBeUndefined();
    expect(sharedFailureCode([])).toBeUndefined();
    expect(codeSentenceMany('NOT_FOUND')).toBe(
      'The server does not know these runs',
    );
    expect(codeSentenceMany(undefined)).toBe('The reads failed');
  });

  test('the snapshot label names the reason for a tone only when the headline cannot', () => {
    expect(snapshotLabel(1, { failed: 0, needsHost: 0 }, false)).toBe(
      'Snapshot 1',
    );
    expect(snapshotLabel(2, { failed: 0, needsHost: 0 }, true)).toBe(
      'Snapshot 2, a check failed',
    );
    expect(snapshotLabel(3, { failed: 0, needsHost: 1 }, false)).toBe(
      'Snapshot 3, no doctor handler',
    );
    expect(snapshotLabel(4, { failed: 2, needsHost: 0 }, true)).toBe(
      'Snapshot 4',
    );
  });
});

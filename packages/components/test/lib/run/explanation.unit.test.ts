import { describe, expect, it } from 'vitest';
import {
  caveatOf,
  eventLabel,
  headlineOf,
  headlineText,
} from '../../../src/lib/run/explanation.js';
import type { WorkflowExplanation } from '../../../src/lib/run/operations.js';

const history = (value: unknown) => value as WorkflowExplanation['history'];
const explanation = (
  blocking: WorkflowExplanation['blocking'],
  historyValue: WorkflowExplanation['history'] = history({
    state: 'complete',
    eventCount: 4,
    pages: 1,
    observedAt: 1,
  }),
) => ({ blocking, history: historyValue }) as WorkflowExplanation;
const pending = (...work: { kind: string; id?: string; attempt?: number }[]) =>
  ({
    state: 'observed-pending-work',
    work: work.map((item) => ({
      source: 'describe',
      state: 'started',
      ...item,
    })),
  }) as unknown as WorkflowExplanation['blocking'];

describe('the headline', () => {
  const name = (item: { id?: string }) => item.id;
  it('names the first thing the run waits on, and counts the rest', () => {
    const headline = headlineOf(
      explanation(
        pending({ kind: 'activity', id: 'charge' }, { kind: 'timer', id: 't' }),
      ),
      name,
    );
    expect(headline).toEqual({
      kind: 'waiting',
      noun: 'activity',
      name: 'charge',
      more: 1,
    });
    expect(headlineText(headline)).toBe(
      'Waiting on activity charge and 1 more',
    );
  });

  it('says the worker is deciding when a workflow task is what is pending', () => {
    expect(
      headlineText(
        headlineOf(explanation(pending({ kind: 'workflow-task' })), name),
      ),
    ).toBe('The worker is deciding what to do next');
  });

  it('says the run waits for a worker, not that one is deciding, when none polls the queue', () => {
    const blocking = explanation(pending({ kind: 'workflow-task' }));
    expect(headlineOf(blocking, name, 'none')).toEqual({ kind: 'no-worker' });
    expect(headlineText(headlineOf(blocking, name, 'none'))).toBe(
      'Waiting for a worker',
    );
    expect(headlineOf(blocking, name, 'polling')).toEqual({
      kind: 'deciding',
    });
  });

  it('says a failing workflow task is being retried, even behind a timer', () => {
    const lone = headlineOf(
      explanation(pending({ kind: 'workflow-task', attempt: 17 })),
      name,
      'polling',
    );
    expect(lone).toEqual({ kind: 'task-retrying', attempt: 17 });
    expect(headlineText(lone)).toBe(
      'Workflow task is being retried, attempt 17',
    );
    expect(
      headlineOf(
        explanation(
          pending(
            { kind: 'timer', id: 't' },
            { kind: 'workflow-task', attempt: 3 },
          ),
        ),
        name,
      ),
    ).toEqual({ kind: 'task-retrying', attempt: 3 });
    expect(
      headlineOf(
        explanation(pending({ kind: 'workflow-task', attempt: 3 })),
        name,
        'none',
      ),
    ).toEqual({ kind: 'no-worker' });
  });

  it('says a paused run is paused, and an unknown blocker is unknown', () => {
    expect(
      headlineText(
        headlineOf(explanation({ state: 'paused', work: [] }), name),
      ),
    ).toBe('This run is paused');
    expect(
      headlineText(
        headlineOf(explanation({ state: 'unknown', work: [] }), name),
      ),
    ).toBe('The observations leave the blocker unknown');
  });
});

describe('the one caveat', () => {
  it('is absent when the history is complete and a blocker is named', () => {
    expect(
      caveatOf(explanation(pending({ kind: 'activity', id: 'a' }))),
    ).toBeUndefined();
  });

  it('says why a partial history may be missing something, for each reason', () => {
    for (const reason of ['limit', 'gap', 'read-failed'] as const)
      expect(
        caveatOf(
          explanation(
            pending({ kind: 'activity' }),
            history({
              state: 'partial',
              reason,
              eventCount: 1,
              pages: 1,
              observedAt: 1,
            }),
          ),
        ),
      ).toMatch(/This may be missing something\.$/);
  });

  it('says an unavailable history leaves the explanation resting on Describe alone', () => {
    expect(
      caveatOf(
        explanation(
          pending({ kind: 'activity' }),
          history({ state: 'unavailable', code: 'UNAVAILABLE' }),
        ),
      ),
    ).toBe('The server did not answer, so this rests on Describe alone.');
  });

  it('says an unknown blocker cannot be named', () => {
    expect(caveatOf(explanation({ state: 'unknown', work: [] }))).toMatch(
      /cannot say what the run is waiting for/,
    );
  });
});

describe('event labels', () => {
  it('reads a type slug as a phrase', () => {
    expect(eventLabel('workflow-execution-signaled')).toBe(
      'Workflow execution signaled',
    );
  });
});

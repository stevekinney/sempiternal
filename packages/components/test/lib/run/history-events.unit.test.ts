import type { HistoryEvent } from 'temporal-web';
import { describe, expect, it } from 'vitest';
import {
  familyOf,
  isMark,
  outcomeOf,
  relatedRunOf,
  shortenIdentity,
  summaryOf,
  summaryText,
} from '../../../src/lib/run/history-events.js';

const event = (
  type: string,
  eventId: string,
  attributes: Record<string, unknown> = {},
) =>
  ({
    type,
    eventId,
    eventType: 0,
    metadata: {},
    attributes,
  }) as unknown as HistoryEvent;
const indexOf = (...events: HistoryEvent[]) =>
  new Map(events.map((one) => [one.eventId, one]));

describe('familyOf', () => {
  it.each([
    ['workflow-execution-started', 'workflow'],
    ['workflow-execution-completed', 'workflow'],
    ['workflow-task-scheduled', 'task'],
    ['workflow-task-failed', 'task'],
    ['activity-task-completed', 'activity'],
    ['timer-fired', 'timer'],
    ['child-workflow-execution-started', 'child'],
    ['start-child-workflow-execution-initiated', 'child'],
    ['workflow-execution-signaled', 'message'],
    ['workflow-execution-update-accepted', 'message'],
    ['marker-recorded', 'sdk'],
    ['upsert-workflow-search-attributes', 'sdk'],
    ['nexus-operation-scheduled', 'nexus'],
  ])('puts %s under %s', (type, family) => {
    expect(familyOf(type)).toBe(family);
  });
});

describe('outcomeOf', () => {
  it('tints failures and timeouts as danger', () => {
    for (const type of [
      'workflow-execution-failed',
      'activity-task-failed',
      'activity-task-timed-out',
      'workflow-task-timed-out',
      'child-workflow-execution-failed',
    ])
      expect(outcomeOf(type)).toBe('danger');
  });
  it('tints cancellations and terminations as warning', () => {
    for (const type of [
      'workflow-execution-canceled',
      'workflow-execution-terminated',
      'activity-task-canceled',
      'child-workflow-execution-terminated',
    ])
      expect(outcomeOf(type)).toBe('warning');
  });
  it('tints only the workflow completing as success', () => {
    expect(outcomeOf('workflow-execution-completed')).toBe('success');
    expect(outcomeOf('activity-task-completed')).toBeUndefined();
    expect(outcomeOf('activity-task-cancel-requested')).toBeUndefined();
    expect(outcomeOf('workflow-execution-continued-as-new')).toBeUndefined();
  });
});

describe('summaryOf', () => {
  it('names an activity that closes from the event that scheduled it', () => {
    const scheduled = event('activity-task-scheduled', '5', {
      activityType: { name: 'chargeCard' },
    });
    const started = event('activity-task-started', '6', {
      scheduledEventId: '5',
      attempt: 2,
    });
    const parts = summaryOf(started, indexOf(scheduled, started));
    expect(summaryText(parts)).toBe('chargeCard, attempt 2');
    expect(parts[0]).toEqual({ text: 'chargeCard', code: true });
  });
  it('says what failed, after the name of the activity', () => {
    const scheduled = event('activity-task-scheduled', '5', {
      activityType: { name: 'chargeCard' },
    });
    const failed = event('activity-task-failed', '8', {
      scheduledEventId: '5',
      failure: { message: 'Card declined' },
    });
    expect(summaryText(summaryOf(failed, indexOf(scheduled, failed)))).toBe(
      'chargeCard: Card declined',
    );
  });
  it('names a signal and a timer as identifiers', () => {
    const signal = event('workflow-execution-signaled', '9', {
      signalName: 'approve',
    });
    expect(summaryOf(signal, indexOf(signal))).toEqual([
      { text: 'approve', code: true },
    ]);
    const timer = event('timer-started', '3', {
      timerId: 'cooldown',
      startToFireTimeout: { seconds: '30', nanos: 0 },
    });
    expect(summaryText(summaryOf(timer, indexOf(timer)))).toBe(
      'cooldown for 30 s',
    );
  });
  it('is empty for an event with nothing to add', () => {
    const scheduled = event('workflow-task-scheduled', '2');
    expect(summaryOf(scheduled, indexOf(scheduled))).toEqual([]);
  });
});

describe('shortenIdentity', () => {
  it('keeps the start and the last four characters of a long worker identity', () => {
    expect(shortenIdentity('worker@lab-0123456789abcdef01234567890a1b2c')).toBe(
      'worker@lab-…1b2c',
    );
    expect(shortenIdentity('worker@lab')).toBe('worker@lab');
  });
});

describe('relatedRunOf', () => {
  it('names the next run of the same workflow', () => {
    expect(
      relatedRunOf(
        event('workflow-execution-continued-as-new', '9', {
          newExecutionRunId: 'run-2',
        }),
        'order-1',
      ),
    ).toEqual({
      relation: 'Continued as',
      workflowId: 'order-1',
      runId: 'run-2',
    });
  });
  it('names the run a run continued from, and its parent', () => {
    expect(
      relatedRunOf(
        event('workflow-execution-started', '1', {
          continuedExecutionRunId: 'run-0',
        }),
        'order-1',
      ),
    ).toEqual({
      relation: 'Continued from',
      workflowId: 'order-1',
      runId: 'run-0',
    });
    expect(
      relatedRunOf(
        event('workflow-execution-started', '1', {
          parentWorkflowExecution: { workflowId: 'parent', runId: 'p-1' },
        }),
        'order-1',
      ),
    ).toEqual({
      relation: 'Parent workflow',
      workflowId: 'parent',
      runId: 'p-1',
    });
  });
  it('names a child by id before it has a run and by run after', () => {
    expect(
      relatedRunOf(
        event('start-child-workflow-execution-initiated', '4', {
          workflowId: 'child-1',
        }),
        'order-1',
      ),
    ).toEqual({ relation: 'Child workflow', workflowId: 'child-1' });
    expect(
      relatedRunOf(
        event('child-workflow-execution-completed', '6', {
          workflowExecution: { workflowId: 'child-1', runId: 'c-1' },
        }),
        'order-1',
      ),
    ).toEqual({
      relation: 'Child workflow',
      workflowId: 'child-1',
      runId: 'c-1',
    });
  });
  it('is undefined for an event that leads nowhere', () => {
    expect(
      relatedRunOf(event('timer-fired', '5', { timerId: 'x' }), 'order-1'),
    ).toBeUndefined();
  });
});

describe('isMark', () => {
  it('draws signals, updates and markers as ticks', () => {
    expect(isMark(event('workflow-execution-signaled', '1'))).toBe(true);
    expect(isMark(event('marker-recorded', '1'))).toBe(true);
    expect(isMark(event('workflow-execution-update-accepted', '1'))).toBe(true);
    expect(isMark(event('timer-fired', '1'))).toBe(false);
  });
});

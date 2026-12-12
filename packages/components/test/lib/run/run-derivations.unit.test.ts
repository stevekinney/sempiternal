import type { HistoryEvent } from 'sempiternal-web';
import { describe, expect, it } from 'vitest';
import {
  activityNameAt,
  elapsed,
  itemsOf,
  maximumAttemptsAt,
} from '../../../src/lib/run/run-derivations.js';

const zero = Date.UTC(2026, 10, 6, 17, 0, 0);
let counter = 0;
const event = (
  type: string,
  secondsIn: number,
  attributes: Record<string, unknown> = {},
  eventId = String(++counter),
) =>
  ({
    type,
    eventId,
    eventType: 0,
    eventTime: {
      seconds: String(Math.floor(zero / 1000 + secondsIn)),
      nanos: Math.round((secondsIn % 1) * 1e9),
    },
    metadata: {},
    attributes,
  }) as unknown as HistoryEvent;

const openRun = () => {
  counter = 0;
  return [
    event('workflow-execution-started', 0),
    event(
      'activity-task-scheduled',
      1,
      {
        activityId: '1',
        activityType: { name: 'reserve' },
        retryPolicy: { maximumAttempts: 3 },
      },
      '2',
    ),
    event(
      'activity-task-started',
      1.5,
      { scheduledEventId: '2', attempt: 1 },
      '3',
    ),
    event(
      'activity-task-completed',
      2,
      { scheduledEventId: '2', startedEventId: '3' },
      '4',
    ),
    event(
      'activity-task-scheduled',
      2.2,
      { activityId: '2', activityType: { name: 'charge' } },
      '5',
    ),
    event(
      'activity-task-started',
      2.5,
      { scheduledEventId: '5', attempt: 2 },
      '6',
    ),
    event('timer-started', 2.2, { timerId: 'cooldown' }, '7'),
  ];
};

describe('the items of a run', () => {
  it('draws an open activity up to now, with when a worker took it and its attempt', () => {
    const items = itemsOf(openRun(), { zero, nowMilliseconds: zero + 4000 });
    const charge = items.find((item) => item.name === 'charge');
    expect(charge).toMatchObject({
      kind: 'activity',
      from: 2200,
      startedAt: 2500,
      to: 4000,
      attempt: 2,
      outcome: 'open',
      openingEventId: '5',
    });
  });

  it('closes an item at the event that ended it, with the way it ended', () => {
    const reserve = itemsOf(openRun(), {
      zero,
      nowMilliseconds: zero + 4000,
    }).find((item) => item.name === 'reserve');
    expect(reserve).toMatchObject({
      from: 1000,
      to: 2000,
      outcome: 'completed',
      attempt: 1,
    });
  });

  it('keeps a timer open until it fires, and a failed activity as failed', () => {
    const events = [
      ...openRun(),
      event('activity-task-failed', 3, { scheduledEventId: '5' }, '8'),
      event('timer-fired', 3.1, { startedEventId: '7' }, '9'),
    ];
    const items = itemsOf(events, { zero, nowMilliseconds: undefined });
    expect(items.find((item) => item.name === 'charge')?.outcome).toBe(
      'failed',
    );
    expect(items.find((item) => item.kind === 'timer')).toMatchObject({
      name: 'cooldown',
      outcome: 'completed',
      to: 3100,
    });
  });

  it('marks what is still open when a run closes as stopped, ending at the last event', () => {
    const items = itemsOf(
      [...openRun(), event('workflow-execution-terminated', 5, {}, '8')],
      { zero, nowMilliseconds: undefined },
    );
    const charge = items.find((item) => item.name === 'charge');
    expect(charge).toMatchObject({ outcome: 'stopped', to: 5000 });
  });

  it('orders items by when they began and names a child workflow by its type', () => {
    counter = 0;
    const items = itemsOf(
      [
        event('workflow-execution-started', 0),
        event(
          'start-child-workflow-execution-initiated',
          1,
          { workflowId: 'child-1', workflowType: { name: 'shipment' } },
          '2',
        ),
        event(
          'child-workflow-execution-started',
          1.2,
          { initiatedEventId: '2' },
          '3',
        ),
        event(
          'child-workflow-execution-completed',
          2,
          { initiatedEventId: '2' },
          '4',
        ),
      ],
      { zero, nowMilliseconds: undefined },
    );
    expect(items).toEqual([
      expect.objectContaining({
        kind: 'child',
        name: 'shipment',
        from: 1000,
        startedAt: 1200,
        to: 2000,
        outcome: 'completed',
      }),
    ]);
  });

  it('draws nothing for a run with no work', () => {
    counter = 0;
    expect(
      itemsOf([event('workflow-execution-started', 0)], {
        zero,
        nowMilliseconds: zero + 1000,
      }),
    ).toEqual([]);
  });
});

describe('what a pending activity is called', () => {
  it('names an activity by the type its scheduling event carries, not by its id', () => {
    expect(activityNameAt(openRun(), '5')).toBe('charge');
    expect(activityNameAt(openRun(), '99')).toBeUndefined();
    expect(activityNameAt(openRun(), undefined)).toBeUndefined();
  });

  it('reads the retry limit from the scheduling event, where zero means no limit', () => {
    expect(maximumAttemptsAt(openRun(), '2')).toBe(3);
    expect(maximumAttemptsAt(openRun(), '5')).toBeUndefined();
  });
});

describe('elapsed time', () => {
  it('reads in the unit that suits it', () => {
    expect(elapsed(0)).toBe('0 ms');
    expect(elapsed(960)).toBe('960 ms');
    expect(elapsed(1400)).toBe('1.4 s');
    expect(elapsed(2350)).toBe('2.35 s');
    expect(elapsed(61_000)).toBe('1 min 1 s');
    expect(elapsed(3_660_000)).toBe('1 h 1 min');
  });
});

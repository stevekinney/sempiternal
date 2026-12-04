import type { HistoryEvent, TemporalFailure } from 'temporal-web';
import { describe, expect, it } from 'vitest';
import {
  activityOf,
  chainOf,
  leadingMessageOf,
  raisedInNexusHandler,
  retryabilityOf,
  stackLinesOf,
} from '../../../src/lib/run/failure-chain.js';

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

const application = (
  message: string,
  attributes: Record<string, unknown> = {},
  stackTrace?: string,
): TemporalFailure => ({
  message,
  ...(stackTrace === undefined ? {} : { stackTrace }),
  info: { type: 'application', attributes } as never,
});
const activity = (
  cause: TemporalFailure,
  attributes: Record<string, unknown> = {},
): TemporalFailure => ({
  message: 'Activity task failed',
  info: {
    type: 'activity',
    attributes: {
      scheduledEventId: '10',
      startedEventId: '11',
      activityType: { name: 'chargeCard' },
      retryState: 4,
      ...attributes,
    },
  } as never,
  cause,
});

const events = [
  event('workflow-execution-started', '1'),
  event('activity-task-scheduled', '10'),
  event('activity-task-started', '11', { scheduledEventId: '10' }),
  event('activity-task-failed', '13', {
    scheduledEventId: '10',
    startedEventId: '11',
  }),
  event('workflow-execution-failed', '20'),
];

describe('chainOf', () => {
  it('puts the root cause first and the layers that wrapped it after, nearest first', () => {
    const chain = chainOf({
      failure: activity(application('Card declined', { type: 'Declined' })),
      events,
    });
    expect(chain.state).toBe('recorded');
    expect(chain.root.kind).toBe('application');
    expect(chain.root.message).toBe('Card declined');
    expect(chain.root.type).toBe('Declined');
    expect(chain.wrappers.map((layer) => layer.kind)).toEqual(['activity']);
  });

  it.each([
    ['application', 'Application error'],
    ['activity', 'Activity failed'],
    ['child-workflow-execution', 'Child workflow failed'],
    ['timeout', 'Timeout'],
    ['canceled', 'Canceled'],
    ['terminated', 'Terminated'],
  ] as const)('labels a %s layer', (type, label) => {
    const wrapped: TemporalFailure = {
      message: 'outer',
      info: { type, attributes: {} } as never,
      cause: application('inner'),
    };
    expect(chainOf({ failure: wrapped, events }).wrappers[0]?.label).toBe(
      label,
    );
  });

  it('leaves out a wrapper message that only repeats its kind and keeps one that says more', () => {
    const chain = chainOf({
      failure: activity(application('Card declined')),
      events,
    });
    expect(chain.wrappers[0]?.message).toBeUndefined();
    const custom: TemporalFailure = {
      ...activity(application('Card declined')),
      message: 'chargeCard gave up after 5 attempts',
    };
    expect(chainOf({ failure: custom, events }).wrappers[0]?.message).toBe(
      'chargeCard gave up after 5 attempts',
    );
  });

  it('cites the attempt that raised the root cause and the events that record each layer', () => {
    const chain = chainOf({
      failure: activity(application('Card declined')),
      events,
    });
    expect(chain.root.events).toEqual([
      {
        eventId: '11',
        type: 'Activity task started',
        note: 'The attempt that raised it',
      },
    ]);
    expect(chain.wrappers[0]?.events.map((cited) => cited.eventId)).toEqual([
      '13',
      '20',
    ]);
  });

  it('reads the non-retryable flag and the retry state', () => {
    const exhausted = chainOf({
      failure: activity(application('Card declined')),
      events,
    });
    expect(retryabilityOf(exhausted.root, exhausted.wrappers)).toBe(
      'exhausted',
    );
    const never = chainOf({
      failure: activity(application('Card declined', { nonRetryable: true })),
      events,
    });
    expect(retryabilityOf(never.root, never.wrappers)).toBe('non-retryable');
    const retryable = chainOf({
      failure: activity(application('Card declined'), { retryState: 1 }),
      events,
    });
    expect(retryabilityOf(retryable.root, retryable.wrappers)).toBe(
      'retryable',
    );
  });

  it('says nothing about retries for a root cause that is not an application failure', () => {
    const chain = chainOf({
      failure: {
        message: 'Timed out',
        info: { type: 'timeout', attributes: {} } as never,
      },
      events,
    });
    expect(retryabilityOf(chain.root, [])).toBeUndefined();
  });

  it('names the activity a failure was raised in', () => {
    const chain = chainOf({
      failure: activity(application('Card declined')),
      events,
    });
    expect(activityOf(chain.root, chain.wrappers)).toBe('chargeCard');
  });

  it('names a Nexus handler as where a failure was raised', () => {
    const nexus = (cause: TemporalFailure): TemporalFailure => ({
      message: 'handler failed',
      cause,
      info: { type: 'nexus-handler', attributes: {} } as never,
    });
    const chain = chainOf({ failure: nexus(application('boom')), events });
    expect(raisedInNexusHandler(chain.wrappers)).toBe(true);
    const plain = chainOf({ failure: application('boom'), events });
    expect(raisedInNexusHandler(plain.wrappers)).toBe(false);
  });

  it('counts the lines of a stack trace', () => {
    const chain = chainOf({
      failure: application('boom', {}, 'a\nb\nc'),
      events,
    });
    expect(chain.root.stackLines).toBe(3);
    expect(stackLinesOf(undefined)).toBe(0);
    expect(stackLinesOf('one')).toBe(1);
  });

  it('builds a failure the server does not record from the closing event alone', () => {
    const chain = chainOf({ failure: undefined, events });
    expect(chain.state).toBe('not-recorded');
    expect(chain.root.label).toBe('Workflow failed');
    expect(chain.root.message).toBeUndefined();
    expect(chain.root.events).toEqual([
      {
        eventId: '20',
        type: 'Workflow execution failed',
        note: 'The event that closed the run',
      },
    ]);
  });

  describe('through a child workflow', () => {
    const child = (cause: TemporalFailure): TemporalFailure => ({
      message: 'Child Workflow execution failed',
      info: {
        type: 'child-workflow-execution',
        attributes: {
          initiatedEventId: '5',
          workflowExecution: { workflowId: 'biller-1', runId: 'run-b' },
          workflowType: { name: 'bill' },
        },
      } as never,
      cause,
    });
    const parentEvents = [
      event('child-workflow-execution-failed', '8', { initiatedEventId: '5' }),
      event('workflow-execution-failed', '9'),
    ];

    it('reads the layers inside the child from the child History', () => {
      const chain = chainOf({
        failure: child(activity(application('Card declined'))),
        events: parentEvents,
        childEvents: new Map([['biller-1', events]]),
      });
      expect(chain.children).toEqual([
        { workflowId: 'biller-1', runId: 'run-b' },
      ]);
      expect(chain.root.scope).toEqual({
        kind: 'child',
        workflowId: 'biller-1',
        runId: 'run-b',
        readable: true,
      });
      expect(chain.root.events.map((cited) => cited.eventId)).toEqual(['11']);
      const [activityLayer, childLayer] = chain.wrappers;
      // The activity is outermost in the child, so it also cites the child's closing event.
      expect(activityLayer?.events.map((cited) => cited.eventId)).toEqual([
        '13',
        '20',
      ]);
      expect(childLayer?.scope).toEqual({ kind: 'this' });
      expect(childLayer?.events.map((cited) => cited.eventId)).toEqual([
        '8',
        '9',
      ]);
    });

    it('cites a grandchild failure from the child History, not from an unrelated parent event', () => {
      const grandchild = (cause: TemporalFailure): TemporalFailure => ({
        message: 'Child Workflow execution failed',
        info: {
          type: 'child-workflow-execution',
          attributes: {
            initiatedEventId: '5',
            workflowExecution: { workflowId: 'payer-1', runId: 'run-p' },
            workflowType: { name: 'pay' },
          },
        } as never,
        cause,
      });
      const chain = chainOf({
        failure: child(grandchild(activity(application('Card declined')))),
        // The parent has a failed child event with the same initiated Event id.
        events: parentEvents,
        childEvents: new Map([
          [
            'biller-1',
            [
              event('child-workflow-execution-failed', '30', {
                initiatedEventId: '5',
              }),
              event('workflow-execution-failed', '31'),
            ],
          ],
          ['payer-1', events],
        ]),
      });
      const cited = chain.wrappers.flatMap((layer) =>
        layer.events.map((entry) => entry.eventId),
      );
      expect(cited).toContain('30');
      // The parent's Event 8 belongs to the first child's layer alone, never the grandchild's.
      const grandchildLayer = chain.wrappers.find((layer) =>
        layer.events.some((entry) => entry.eventId === '30'),
      );
      expect(
        grandchildLayer?.events.map((entry) => entry.eventId),
      ).not.toContain('8');
    });

    it('cites nothing from a child History that could not be read, and says so', () => {
      const chain = chainOf({
        failure: child(activity(application('Card declined'))),
        events: parentEvents,
        childEvents: new Map([['biller-1', 'unreadable']]),
      });
      expect(chain.root.scope).toMatchObject({
        kind: 'child',
        readable: false,
      });
      expect(chain.root.events).toEqual([]);
      expect(chain.wrappers[0]?.events).toEqual([]);
      expect(chain.wrappers[1]?.events.map((cited) => cited.eventId)).toEqual([
        '8',
        '9',
      ]);
    });
  });
});

describe('leadingMessageOf', () => {
  const chainOfMessages = (...messages: string[]) =>
    messages.reduceRight<{ message: string; cause?: unknown } | undefined>(
      (cause, message) => ({ message, ...(cause && { cause }) }),
      undefined,
    );

  it.each([
    [
      'keeps what the application said around the failure it caught',
      [
        'Payment for order-901 was rejected',
        'Activity task failed',
        'Do not honor',
      ],
      'Payment for order-901 was rejected',
    ],
    [
      'passes over the wrappers around a cause',
      [
        'Child Workflow execution failed',
        'Activity task failed',
        'Ledger closed',
      ],
      'Ledger closed',
    ],
    [
      'passes over the Nexus wrapper to what the handler said',
      [
        'nexus operation completed unsuccessfully',
        'Fixture terminal handler error',
        'Invalid fixture value',
      ],
      'Fixture terminal handler error',
    ],
    [
      'passes over a layer with no message',
      ['Activity task failed', '', 'Card declined'],
      'Card declined',
    ],
    [
      'says the innermost wrapper when there is nothing but wrappers',
      ['Child Workflow execution failed', 'Activity task failed', ''],
      'Activity task failed',
    ],
  ])('%s', (_, messages, expected) => {
    expect(leadingMessageOf(chainOfMessages(...messages))).toBe(expected);
  });

  it('is undefined without a failure or a message', () => {
    expect(
      leadingMessageOf(
        chainOfMessages(
          'Activity task timed out',
          'activity StartToClose timeout',
        ),
      ),
    ).toBe('activity StartToClose timeout');
    expect(
      leadingMessageOf(chainOfMessages('Child Workflow execution terminated')),
    ).toBe('Child Workflow execution terminated');
    expect(leadingMessageOf(undefined)).toBeUndefined();
    expect(leadingMessageOf({ message: '' })).toBeUndefined();
  });

  it('leaves the Nexus wrapper off its layer in the chain too', () => {
    const chain = chainOf({
      failure: {
        message: 'nexus operation completed unsuccessfully',
        info: { type: 'nexus-operation-execution', attributes: {} } as never,
        cause: application('boom'),
      },
      events,
    });
    expect(chain.wrappers[0]?.message).toBeUndefined();
    expect(chain.root.message).toBe('boom');
  });
});

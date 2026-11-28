// The runs the Failure specs read. A failed run is the run-now `failed` scenario with the failure
// `workflow.result` returns replaced by a chain (an activity around an application error, a child
// workflow around that, every kind of wrapper) and, for a failure that came up through a child, a
// History for the child. Every answer is validated against the gateway's own schemas.

import type { Page } from '@playwright/test';
import {
  installGatewayStub,
  type Envelope,
  type StubAnswer,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  connectionId,
  namespace,
  runHandlers,
  runId,
  runPath,
  timelineOf,
  workflowId,
  type RunScenario,
  type RunStub,
} from '../run-now/run-stubs.ts';

export const failurePath = (id?: string) => `${runPath(id)}/failure`;

export const childWorkflowId = 'biller-7c1d';
export const childRunId = 'c0ffee00-0000-4000-8000-c0ffee0000c1';

const execution = (wid = workflowId, id = runId) => ({
  kind: 'workflow-execution' as const,
  connectionId,
  namespace,
  workflowId: wid,
  runId: id,
});

type Failure = {
  message?: string;
  stackTrace?: string;
  info: { type: string; attributes?: Record<string, unknown> };
  cause?: Failure;
};

export const stackTrace =
  'at chargeCard (activities/billing.ts:42:11)\nat processTicksAndRejections (node:internal/process/task_queues:105:5)\nat async attempt (activities/retry.ts:18:7)';

/** What the failure's layers are made of, from the outside in. */
export type Layers = (
  'terminated' | 'canceled' | 'timeout' | 'child' | 'activity' | 'application'
)[];

export type FailureOptions = {
  /** The layers of the failure, outermost first; the last is the root cause. */
  layers?: Layers;
  /** The root cause's own message. */
  message?: string;
  nonRetryable?: boolean;
  /** The activity's retry state code: 4 is `maximum-attempts-reached`. */
  retryState?: number;
  stack?: string | null;
  /** The server records no failure body at all. */
  notRecorded?: boolean;
  /** A child workflow's History: readable, or refused. */
  childHistory?: 'readable' | 'forbidden';
  /** This run's History first page holds this many events, and the page after it fails. */
  historyFailsAfter?: number;
  /** Handlers a spec replaces. */
  handlers?: StubHandlers;
};

type Event = ReturnType<typeof timelineOf>['events'][number];

/** The History of a child that failed in an activity, as the failed run's own has it. */
function childEvents(): Event[] {
  const time = (seconds: number) => ({
    seconds: String(
      Math.floor(Date.UTC(2026, 10, 6, 17, 0, 0) / 1000 + seconds),
    ),
    nanos: 0,
  });
  const make = (
    eventId: number,
    type: string,
    eventType: number,
    attributes: Record<string, unknown>,
  ): Event => ({
    type,
    eventId: String(eventId),
    eventType,
    eventTime: time(eventId * 0.1),
    metadata: {},
    attributes,
  });
  return [
    make(1, 'workflow-execution-started', 1, {
      workflowType: { name: 'bill' },
      taskQueue: { name: 'orders' },
    }),
    make(2, 'workflow-task-scheduled', 5, { taskQueue: { name: 'orders' } }),
    make(3, 'workflow-task-started', 6, { scheduledEventId: '2' }),
    make(4, 'workflow-task-completed', 7, {
      scheduledEventId: '2',
      startedEventId: '3',
    }),
    make(5, 'activity-task-scheduled', 10, {
      activityId: '1',
      activityType: { name: 'chargeCard' },
    }),
    make(6, 'activity-task-started', 11, {
      scheduledEventId: '5',
      attempt: 5,
    }),
    make(7, 'activity-task-failed', 13, {
      scheduledEventId: '5',
      startedEventId: '6',
      failure: { message: 'Card declined' },
    }),
    make(8, 'workflow-task-scheduled', 5, { taskQueue: { name: 'orders' } }),
    make(9, 'workflow-task-started', 6, { scheduledEventId: '8' }),
    make(10, 'workflow-task-completed', 7, {
      scheduledEventId: '8',
      startedEventId: '9',
    }),
    make(11, 'workflow-execution-failed', 3, {
      failure: { message: 'Card declined' },
      retryState: 5,
    }),
  ];
}

const forbidden: StubAnswer = {
  error: {
    code: 'FORBIDDEN',
    message: 'Not allowed to read this workflow.',
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  },
};

/** Handlers for a failed run whose failure is built from the options. */
export function failureRun(options: FailureOptions = {}): RunStub {
  const scenario: RunScenario = { status: 'failed' };
  const stub = runHandlers(scenario);
  const timeline = timelineOf(scenario);
  const started = timeline.events.find(
    (event) =>
      event.type === 'activity-task-started' &&
      event.attributes.scheduledEventId === timeline.charge,
  );
  const layers = options.layers ?? ['activity', 'application'];
  const throughChild = layers.includes('child');
  // Inside a child the activity is the child's own: its events are the child's.
  const activityIds = throughChild
    ? { scheduledEventId: '5', startedEventId: '6' }
    : {
        scheduledEventId: timeline.charge,
        startedEventId: started?.eventId ?? '1',
      };
  const build = (index: number): Failure | undefined => {
    const layer = layers[index];
    if (layer === undefined) return undefined;
    const cause = build(index + 1);
    const base = cause === undefined ? {} : { cause };
    switch (layer) {
      case 'application':
        return {
          message: options.message ?? 'Card declined',
          ...(options.stack === null
            ? {}
            : { stackTrace: options.stack ?? stackTrace }),
          info: {
            type: 'application',
            attributes: {
              type: 'CardDeclined',
              ...(options.nonRetryable === true ? { nonRetryable: true } : {}),
            },
          },
          ...base,
        };
      case 'activity':
        return {
          message: 'Activity task failed',
          info: {
            type: 'activity',
            attributes: {
              ...activityIds,
              activityType: { name: 'chargeCard' },
              retryState: options.retryState ?? 4,
            },
          },
          ...base,
        };
      case 'child':
        return {
          message: 'Child Workflow execution failed',
          info: {
            type: 'child-workflow-execution',
            attributes: {
              workflowExecution: {
                workflowId: childWorkflowId,
                runId: childRunId,
              },
              workflowType: { name: 'bill' },
            },
          },
          ...base,
        };
      case 'timeout':
        return {
          message: 'Activity timed out',
          info: { type: 'timeout', attributes: { timeoutType: 1 } },
          ...base,
        };
      case 'canceled':
        return {
          message: 'Canceled by the workflow',
          info: { type: 'canceled', attributes: {} },
          ...base,
        };
      case 'terminated':
        return {
          message: 'Terminated by an operator',
          info: { type: 'terminated', attributes: {} },
          ...base,
        };
    }
  };
  const failure = options.notRecorded === true ? undefined : build(0);
  const result = stub.handlers['workflow.result'];
  const history = stub.handlers['history.page'];
  if (result === undefined || history === undefined)
    throw new Error('the run stub has no result or history handler');
  const handlers: StubHandlers = {
    ...stub.handlers,
    'workflow.result': () => ({
      data: {
        execution: execution(),
        eventId: timeline.closeEventId ?? '1',
        status: 'failed' as const,
        ...(failure === undefined ? {} : { failure }),
        retryState: 'maximum-attempts-reached',
        retryStateCode: 4,
      },
    }),
    'history.page': async (input) => {
      const asked = (input as { execution: { workflowId: string } }).execution
        .workflowId;
      if (asked !== childWorkflowId) {
        const limit = options.historyFailsAfter;
        if (limit === undefined) return history(input);
        if ((input as { cursor?: string }).cursor !== undefined)
          return {
            error: {
              code: 'UNAVAILABLE' as const,
              message: 'The server did not answer.',
              retry: 'safe-to-retry' as const,
              outcome: 'not-dispatched' as const,
            },
          };
        const answer = await history(input);
        if (!('data' in answer)) return answer;
        const page = answer.data as { entries: Event[] };
        return {
          data: {
            ...page,
            entries: page.entries.slice(0, limit),
            cursor: Buffer.from(String(limit)).toString('base64'),
          },
        };
      }
      stub.calls.push({ operation: 'history.page:child', input });
      if (options.childHistory === 'forbidden') return forbidden;
      return {
        data: {
          execution: execution(childWorkflowId, childRunId),
          source: 'history' as const,
          entries: childEvents(),
        },
      };
    },
    ...options.handlers,
  };
  return { ...stub, handlers };
}

/** Opens the Failure tab of a failed run the stubbed application reads. */
export async function openFailure(
  page: Page,
  options: FailureOptions = {},
): Promise<{
  stub: RunStub;
  /** Every request the page has sent, kept up to date as it sends more. */
  requests: Envelope[];
}> {
  const stub = failureRun(options);
  const installed = await installGatewayStub(page, stub.handlers);
  await visit(page, failurePath());
  return { stub, requests: installed.requests };
}

/** The ids the failed run's own History holds, as the stub records them. */
export const failedTimeline = () => {
  const timeline = timelineOf({ status: 'failed' });
  const find = (type: string) =>
    timeline.events.find((event) => event.type === type)?.eventId ?? '';
  return {
    charge: timeline.charge,
    started:
      timeline.events.find(
        (event) =>
          event.type === 'activity-task-started' &&
          event.attributes.scheduledEventId === timeline.charge,
      )?.eventId ?? '',
    failed: find('activity-task-failed'),
    closed: timeline.closeEventId ?? '',
  };
};

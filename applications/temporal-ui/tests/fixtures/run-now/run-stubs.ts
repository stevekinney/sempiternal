// The gateway answers the run frame and Now specs share. A scenario says what the run should look
// like (open or closed, whether a worker polls it, what it waits on, how it ended), and the
// answers are derived from that, so no spec states a count or a name the page did not read. Every
// shape is validated against the operation output schemas by the gateway stub, so a stub that
// drifts from the contract throws instead of letting a spec pass on a shape the gateway would
// never send.

import {
  namespaceListHandler,
  runArtifactsHandler,
  type StubAnswer,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

export const connectionId = 'local';
export const namespace = 'default';
export const workflowId = 'order-4f2a';
export const runId = 'c0ffee00-0000-4000-8000-c0ffee000001';
export const nextRunId = 'c0ffee00-0000-4000-8000-c0ffee000002';
export const resetRunId = 'c0ffee00-0000-4000-8000-c0ffee000003';
export const runPath = (id = runId, wid = workflowId) =>
  `/connections/${connectionId}/namespaces/${namespace}/workflows/${encodeURIComponent(wid)}/runs/${id}`;
export const queue = 'orders';

const start = Date.UTC(2026, 10, 6, 17, 0, 0) / 1000;

export type Status =
  | 'running'
  | 'paused'
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'terminated'
  | 'continued-as-new'
  | 'timed-out';
const statusCodes: Record<Status, number> = {
  running: 1,
  completed: 2,
  failed: 3,
  canceled: 4,
  terminated: 5,
  'continued-as-new': 6,
  'timed-out': 7,
  paused: 8,
};
const retryNames = [
  'unspecified',
  'in-progress',
  'non-retryable-failure',
  'timeout',
  'maximum-attempts-reached',
  'retry-policy-not-set',
  'internal-server-error',
  'cancel-requested',
];

export type Blocker =
  'activity' | 'workflow-task' | 'timer' | 'nexus' | 'unknown' | 'paused';
export type HistoryReading =
  'complete' | 'limit' | 'gap' | 'read-failed' | 'unavailable';
export type Statistics = 'backlog' | 'zero' | 'unreported' | 'unavailable';

export type RunScenario = {
  status: Status;
  /** How many workers poll the task queue; `unreadable` makes the queue part of the explanation unavailable. */
  workers?: 'polling' | 'none' | 'unreadable';
  blocker?: Blocker;
  historyReading?: HistoryReading;
  statistics?: Statistics;
  /** The explanation fails with this code (an open run is still described). */
  explainFails?: string;
  /** `workflow.describe` fails with this code. */
  describeFails?: string;
  /** Worker versioning the description reports. */
  versioning?: {
    deployment: string;
    buildId: string;
    behavior: 'pinned' | 'auto-upgrade';
    override?: 'auto-upgrade' | 'pinned' | 'one-time';
    overrideBuild?: string;
    overrideBy?: string;
  };
  resetRunId?: string;
  /** The failure message a failed run closed with. */
  failureMessage?: string;
  retryState?: number;
  terminatedReason?: string;
  /** What `workflow.result` returns for the followed chain, when followRuns is true. */
  followedTo?: { status: Status };
  /** A History page limit: how many events the first page holds. */
  pageSize?: number;
  /** Event ids the History pages leave out, so the page reads a gap. */
  omit?: number[];
  /** The state `attached-nexus.describe` reports for the pending Nexus operation. */
  nexusState?: string;
  /** More activities, for a long chart. */
  extraActivities?: number;
  /** The stack trace query answers this, or fails with this code. */
  stackTrace?:
    { text: string } | { fails: string; message: string } | { rejected: true };
  workflowType?: string;
  /** A run that has started no activity, timer or child workflow: its chart has nothing to draw. */
  bare?: boolean;
  /** Events the History holds besides the run's own work: a signal, a child, a marker. They sit between the first activities and the close. */
  extraEvents?: {
    type: string;
    attributes?: Record<string, unknown>;
    /** Attributes that name an earlier extra event, by its position in this list, as its event id. */
    links?: Record<string, number>;
  }[];
};

const time = (seconds: number) => {
  const whole = Math.floor(start + seconds);
  return {
    seconds: String(whole),
    nanos: Math.round((start + seconds - whole) * 1e9),
  };
};
const text = (value: string) => Buffer.from(value).toString('base64');
const jsonPayload = (value: unknown) => ({
  metadata: { encoding: text('json/plain') },
  data: text(JSON.stringify(value)),
});

type Event = {
  type: string;
  eventId: string;
  eventType: number;
  eventTime: { seconds: string; nanos: number };
  metadata: Record<string, never>;
  attributes: Record<string, unknown>;
};
const codes: Record<string, number> = {
  'workflow-execution-started': 1,
  'workflow-execution-completed': 2,
  'workflow-execution-failed': 3,
  'workflow-task-scheduled': 5,
  'workflow-task-started': 6,
  'workflow-task-completed': 7,
  'activity-task-scheduled': 10,
  'activity-task-started': 11,
  'activity-task-completed': 12,
  'activity-task-failed': 13,
  'timer-started': 17,
  'timer-fired': 18,
  'marker-recorded': 25,
  'workflow-execution-signaled': 26,
  'start-child-workflow-execution-initiated': 29,
  'child-workflow-execution-started': 31,
  'child-workflow-execution-completed': 32,
  'workflow-execution-update-accepted': 41,
  'workflow-execution-terminated': 27,
  'workflow-execution-continued-as-new': 28,
};

/** The recorded events of a scenario, when the run closed or was last seen, and what is pending. */
export function timelineOf(scenario: RunScenario) {
  const events: Event[] = [];
  const add = (
    type: string,
    at: number,
    attributes: Record<string, unknown> = {},
  ) => {
    const eventId = String(events.length + 1);
    events.push({
      type,
      eventId,
      eventType: codes[type] as number,
      eventTime: time(at),
      metadata: {},
      attributes,
    });
    return eventId;
  };
  const open = scenario.status === 'running' || scenario.status === 'paused';
  add('workflow-execution-started', 0, {
    workflowType: { name: scenario.workflowType ?? 'order' },
    taskQueue: { name: queue },
    firstExecutionRunId: runId,
    originalExecutionRunId: runId,
  });
  const taskCycle = (at: number) => {
    const scheduled = add('workflow-task-scheduled', at, {
      taskQueue: { name: queue },
    });
    const started = add('workflow-task-started', at + 0.01, {
      scheduledEventId: scheduled,
    });
    add('workflow-task-completed', at + 0.05, {
      scheduledEventId: scheduled,
      startedEventId: started,
    });
  };
  taskCycle(0);
  if (scenario.bare === true) {
    let bareClose: string | undefined;
    if (open) {
      add('workflow-task-scheduled', 0.1, { taskQueue: { name: queue } });
    } else {
      bareClose = add('workflow-execution-completed', 0.2, {
        result: { payloads: [jsonPayload({ order: 'paid' })] },
      });
    }
    return {
      events,
      observed: open ? 0.1 : 0.2,
      closeEventId: bareClose,
      charge: '1',
      cooldown: '1',
    };
  }
  const reserve = add('activity-task-scheduled', 0.06, {
    activityId: '1',
    activityType: { name: 'reserveStock' },
    retryPolicy: { maximumAttempts: 3 },
  });
  const reserveStarted = add('activity-task-started', 0.12, {
    scheduledEventId: reserve,
    attempt: 1,
  });
  add('activity-task-completed', 0.9, {
    scheduledEventId: reserve,
    startedEventId: reserveStarted,
  });
  taskCycle(0.9);
  const charge = add('activity-task-scheduled', 0.96, {
    activityId: '2',
    activityType: { name: 'chargeCard' },
    retryPolicy: { maximumAttempts: 5 },
  });
  const cooldown = add('timer-started', 0.96, {
    timerId: 'cooldown',
    startToFireTimeout: { seconds: '30', nanos: 0 },
  });
  const chargeStarted = add('activity-task-started', 1.4, {
    scheduledEventId: charge,
    attempt: 2,
  });
  for (let index = 0; index < (scenario.extraActivities ?? 0); index += 1) {
    const at = 1.5 + index * 0.1;
    const extra = add('activity-task-scheduled', at, {
      activityId: `x${index}`,
      activityType: { name: `sync${index}` },
    });
    const extraStarted = add('activity-task-started', at + 0.05, {
      scheduledEventId: extra,
      attempt: 1,
    });
    add('activity-task-completed', at + 0.3, {
      scheduledEventId: extra,
      startedEventId: extraStarted,
    });
  }
  const extraIds: string[] = [];
  (scenario.extraEvents ?? []).forEach((extra, index) => {
    const linked = Object.fromEntries(
      Object.entries(extra.links ?? {}).map(([key, position]) => [
        key,
        extraIds[position],
      ]),
    );
    extraIds.push(
      add(extra.type, 1.45 + index * 0.001, {
        ...extra.attributes,
        ...linked,
      }),
    );
  });
  let observed = 2.3 + (scenario.extraActivities ?? 0) * 0.1;
  let closeEventId: string | undefined;
  if (!open) {
    if (scenario.status === 'failed') {
      add('activity-task-failed', 2.0, {
        scheduledEventId: charge,
        startedEventId: chargeStarted,
        failure: { message: 'Card declined' },
        retryState: 2,
      });
      add('timer-fired', 2.05, {
        timerId: 'cooldown',
        startedEventId: cooldown,
      });
      taskCycle(2.1);
      closeEventId = add('workflow-execution-failed', 2.2, {
        failure: { message: scenario.failureMessage ?? 'Card declined' },
        retryState: scenario.retryState ?? 5,
      });
    } else {
      add('activity-task-completed', 2.0, {
        scheduledEventId: charge,
        startedEventId: chargeStarted,
      });
      add('timer-fired', 2.05, {
        timerId: 'cooldown',
        startedEventId: cooldown,
      });
      taskCycle(2.1);
      closeEventId =
        scenario.status === 'completed'
          ? add('workflow-execution-completed', 2.2, {
              result: { payloads: [jsonPayload({ order: 'paid' })] },
            })
          : scenario.status === 'terminated'
            ? add('workflow-execution-terminated', 2.2, {
                reason: scenario.terminatedReason ?? 'Stopped by an operator',
              })
            : scenario.status === 'continued-as-new'
              ? add('workflow-execution-continued-as-new', 2.2, {
                  newExecutionRunId: nextRunId,
                })
              : add('workflow-execution-completed', 2.2);
    }
    observed = 2.2;
  } else {
    taskCycle(2.3);
    observed = 2.35 + (scenario.extraActivities ?? 0) * 0.1;
  }
  return { events, observed, closeEventId, charge, cooldown };
}

const execution = (id = runId) => ({
  kind: 'workflow-execution' as const,
  connectionId,
  namespace,
  workflowId,
  runId: id,
});

const failure = (code: string, message: string): StubAnswer => ({
  error: {
    code: code as never,
    message,
    retry: code === 'NOT_FOUND' ? 'do-not-retry' : 'safe-to-retry',
    outcome: 'not-dispatched',
  },
});

const statusFields = (status: Status) => ({
  status,
  statusCode: statusCodes[status],
});

function descriptionOf(scenario: RunScenario) {
  const open = scenario.status === 'running' || scenario.status === 'paused';
  const { observed, events } = timelineOf(scenario);
  const versioning = scenario.versioning;
  const version = versioning && {
    deployment: versioning.deployment,
    buildId: versioning.overrideBuild ?? versioning.buildId,
  };
  const override =
    versioning?.override === 'auto-upgrade'
      ? { type: 'auto-upgrade' as const }
      : versioning?.override === 'pinned' && version
        ? { type: 'pinned' as const, behavior: 1, version }
        : versioning?.override === 'one-time' && version
          ? { type: 'one-time' as const, version }
          : { type: 'none' as const };
  return {
    execution: execution(),
    ...statusFields(scenario.status),
    workflowType: scenario.workflowType ?? 'order',
    startTime: time(0),
    ...(open ? {} : { closeTime: time(observed) }),
    observation: {
      workflowExecutionInfo: {
        historyLength: String(events.length),
        ...(versioning === undefined
          ? {}
          : {
              versioningInfo: {
                behavior: versioning.behavior === 'pinned' ? 1 : 2,
                deploymentVersion: {
                  deploymentName: versioning.deployment,
                  buildId: versioning.buildId,
                },
                ...(versioning.overrideBy === undefined
                  ? {}
                  : {
                      versioningOverride: { identity: versioning.overrideBy },
                    }),
              },
            }),
      },
      ...(scenario.resetRunId === undefined
        ? {}
        : { workflowExtendedInfo: { resetRunId: scenario.resetRunId } }),
    },
    versioningOverride: override,
  };
}

function explanationOf(scenario: RunScenario, recorded?: readonly Event[]) {
  const timeline = timelineOf(scenario);
  const { observed, charge, cooldown } = timeline;
  const events = recorded ?? timeline.events;
  const open = scenario.status === 'running' || scenario.status === 'paused';
  const blocker: Blocker =
    scenario.blocker ?? (scenario.status === 'paused' ? 'paused' : 'activity');
  const activity = {
    kind: 'activity' as const,
    state: 'started',
    source: 'describe' as const,
    id: '2',
    attempt: 2,
    eventId: charge,
  };
  const timer = {
    kind: 'timer' as const,
    state: 'waiting-to-fire',
    source: 'history' as const,
    id: 'cooldown',
    eventId: cooldown,
  };
  const work =
    blocker === 'activity'
      ? [activity, timer]
      : blocker === 'timer'
        ? [timer]
        : blocker === 'workflow-task'
          ? [
              {
                kind: 'workflow-task' as const,
                state: 'scheduled',
                source: 'describe' as const,
                attempt: 1,
                eventId: String(events.length),
              },
            ]
          : blocker === 'nexus'
            ? [
                {
                  kind: 'nexus' as const,
                  state: 'backing-off',
                  source: 'describe' as const,
                  eventId: charge,
                },
              ]
            : [];
  const [first, ...rest] = work;
  const blocking = !open
    ? { state: 'closed' as const, work: [] }
    : blocker === 'paused'
      ? { state: 'paused' as const, work: [] }
      : first === undefined
        ? { state: 'unknown' as const, work: [] }
        : { state: 'observed-pending-work' as const, work: [first, ...rest] };
  const observedAt = Math.round((start + observed) * 1000);
  const sample = {
    eventCount: events.length,
    pages: 1,
    lastEventId: String(events.length),
    observedAt,
  };
  const reading = scenario.historyReading ?? 'complete';
  const history =
    reading === 'complete'
      ? { state: 'complete' as const, ...sample }
      : reading === 'unavailable'
        ? { state: 'unavailable' as const, code: 'UNAVAILABLE' as const }
        : { state: 'partial' as const, reason: reading, ...sample };
  const workers = scenario.workers ?? 'polling';
  const statistics =
    (scenario.statistics ?? 'backlog') === 'backlog'
      ? { state: 'reported' as const, approximateBacklogCount: '3' }
      : scenario.statistics === 'zero'
        ? { state: 'reported' as const, approximateBacklogCount: '0' }
        : scenario.statistics === 'unreported'
          ? { state: 'unreported' as const }
          : { state: 'unavailable' as const, code: 'UNAVAILABLE' as const };
  return {
    execution: execution(),
    summary: 'Waiting on the work the server reports as pending.',
    workflow: {
      ...statusFields(scenario.status),
      workflowType: scenario.workflowType ?? 'order',
      observedAt,
    },
    history,
    events: events
      .filter(
        (event) =>
          !event.type.startsWith('workflow-task-') || event === events.at(-1),
      )
      .slice(-16)
      .map(({ eventId, type, eventType, eventTime }) => ({
        eventId,
        type,
        eventType,
        eventTime,
      })),
    blocking,
    taskQueue:
      workers === 'unreadable'
        ? { state: 'unavailable' as const, code: 'UNAVAILABLE' as const }
        : {
            state: 'observed' as const,
            name: queue,
            observedAt,
            statistics,
            recentPollers: {
              state: 'reported' as const,
              count: workers === 'polling' ? 2 : 0,
            },
          },
  };
}

export type FollowControl = {
  /** Records an Event and answers the long poll that is waiting for it. */
  push(type: string, attributes?: Record<string, unknown>): void;
  /** Ends the stream the way a closed run does: a page with no cursor. */
  close(): void;
};

export type RunStub = {
  handlers: StubHandlers;
  follow: FollowControl;
  /** Every operation the stub was asked for, in order. */
  calls: { operation: string; input: unknown }[];
};

const cursorOf = (eventId: string) => Buffer.from(eventId).toString('base64');
const eventIdOf = (cursor: string | undefined) =>
  cursor === undefined ? 0 : Number(Buffer.from(cursor, 'base64').toString());

/** Handlers for one run. A spec overrides any of them, by operation, to hold or change an answer. */
export function runHandlers(scenario: RunScenario): RunStub {
  const timeline = timelineOf(scenario);
  const recorded: Event[] = [...timeline.events];
  let closedStream = false;
  const calls: RunStub['calls'] = [];
  const page = (after: number, limit?: number) => {
    const entries = recorded
      .filter(
        (event) =>
          Number(event.eventId) > after &&
          !(scenario.omit ?? []).includes(Number(event.eventId)),
      )
      .slice(0, limit);
    const last = entries.at(-1);
    const more =
      last !== undefined &&
      Number(last.eventId) < Number(recorded.at(-1)?.eventId);
    return {
      execution: execution(),
      source: 'history' as const,
      entries,
      ...(more && last !== undefined ? { cursor: cursorOf(last.eventId) } : {}),
    };
  };
  const answerFollow = (after: number): StubAnswer | undefined => {
    const entries = recorded.filter((event) => Number(event.eventId) > after);
    if (entries.length === 0 && !closedStream) return undefined;
    const last = entries.at(-1);
    return {
      data: {
        execution: execution(),
        source: 'history' as const,
        entries,
        ...(closedStream || last === undefined
          ? {}
          : { cursor: cursorOf(last.eventId) }),
      },
    };
  };
  const pending: { after: number; resolve: (answer: StubAnswer) => void }[] =
    [];
  const flush = () => {
    // A copy, because answering a request takes it out of `pending` mid-loop.
    for (const request of pending.slice()) {
      const answer = answerFollow(request.after);
      if (answer === undefined) continue;
      pending.splice(pending.indexOf(request), 1);
      request.resolve(answer);
    }
  };
  const record =
    <Input>(
      operation: string,
      answer: (input: Input) => StubAnswer | Promise<StubAnswer>,
    ) =>
    async (input: unknown) => {
      calls.push({ operation, input });
      return answer(input as Input);
    };
  const handlers: StubHandlers = {
    ...namespaceListHandler([namespace]),
    ...runArtifactsHandler(),
    'workflow.describe': record('workflow.describe', () =>
      scenario.describeFails === undefined
        ? { data: descriptionOf(scenario) }
        : failure(
            scenario.describeFails,
            scenario.describeFails === 'NOT_FOUND'
              ? 'Workflow execution not found.'
              : 'The server did not answer.',
          ),
    ),
    'workflow.explain': record('workflow.explain', () =>
      scenario.explainFails === undefined
        ? { data: explanationOf(scenario, recorded) }
        : failure(scenario.explainFails, 'The server did not answer.'),
    ),
    'history.page': record<{ cursor?: string; pageSize?: number }>(
      'history.page',
      (input) => ({
        data: page(
          eventIdOf(input.cursor),
          scenario.pageSize ?? input.pageSize,
        ),
      }),
    ),
    'history.follow': record<{ cursor?: string }>(
      'history.follow',
      (input) =>
        new Promise<StubAnswer>((resolve) => {
          const after = eventIdOf(input.cursor);
          const answer = answerFollow(after);
          if (answer !== undefined) resolve(answer);
          else pending.push({ after, resolve });
        }),
    ),
    'workflow.result': record<{ followRuns?: boolean }>(
      'workflow.result',
      (input) => {
        const followed =
          input.followRuns === true && scenario.followedTo !== undefined;
        const status = followed
          ? (scenario.followedTo?.status ?? scenario.status)
          : scenario.status;
        const closed = {
          execution: followed ? execution(nextRunId) : execution(),
          eventId: timeline.closeEventId ?? '1',
        };
        switch (status) {
          case 'completed':
            return {
              data: {
                ...closed,
                status,
                result: [jsonPayload({ order: 'paid' })],
              },
            };
          case 'failed':
            return {
              data: {
                ...closed,
                status,
                failure: {
                  message: scenario.failureMessage ?? 'Card declined',
                  info: { type: 'unspecified' as const },
                },
                retryState: retryNames[scenario.retryState ?? 5] ?? 'unknown',
                retryStateCode: scenario.retryState ?? 5,
              },
            };
          case 'timed-out':
            return {
              data: {
                ...closed,
                status,
                retryState: 'timeout',
                retryStateCode: 3,
              },
            };
          case 'canceled':
            return { data: { ...closed, status, details: [] } };
          case 'terminated':
            return {
              data: {
                ...closed,
                status,
                reason: scenario.terminatedReason ?? 'Stopped by an operator',
                details: [],
              },
            };
          default:
            return {
              data: {
                ...closed,
                status: 'continued-as-new' as const,
                nextExecution: execution(nextRunId),
              },
            };
        }
      },
    ),
    'workflow.stack-trace': record<{ mode: string }>(
      'workflow.stack-trace',
      (input) => {
        const queryName =
          input.mode === 'enhanced'
            ? ('__enhanced_stack_trace' as const)
            : ('__stack_trace' as const);
        const trace = scenario.stackTrace ?? {
          text: 'at awaitActivity (workflow/order.ts:48:12)\nat order (workflow/order.ts:31:5)',
        };
        if ('fails' in trace) return failure(trace.fails, trace.message);
        if ('rejected' in trace)
          return {
            data: {
              execution: execution(),
              queryName,
              state: 'rejected' as const,
              result: [],
              observation: {},
            },
          };
        return {
          data: {
            execution: execution(),
            queryName,
            state: 'observed' as const,
            result: [jsonPayload(trace.text)],
            observation: {},
          },
        };
      },
    ),
    'attached-nexus.describe': record('attached-nexus.describe', () => ({
      data: {
        events: [],
        historyIncomplete: false,
        pending: {
          state: (scenario.nexusState ?? 'backing-off') as 'backing-off',
          stateCode: 2,
          links: [],
          observation: {},
          lastAttemptFailure: {
            message: 'The endpoint did not answer.',
            info: { type: 'unspecified' as const },
          },
        },
      },
    })),
  };
  return {
    handlers,
    calls,
    follow: {
      push(type, attributes = {}) {
        const eventId = String(recorded.length + 1);
        recorded.push({
          type,
          eventId,
          eventType: codes[type] ?? 26,
          eventTime: time(timeline.observed + recorded.length * 0.01),
          metadata: {},
          attributes,
        });
        flush();
      },
      close() {
        closedStream = true;
        flush();
      },
    },
  };
}

/** The scenarios the specs and captures walk through. */
export const scenarios = {
  open: { status: 'running' },
  noWorker: { status: 'running', workers: 'none' },
  completed: { status: 'completed' },
  failed: { status: 'failed' },
  continuedAsNew: { status: 'continued-as-new' },
  terminated: { status: 'terminated' },
  paused: { status: 'paused', blocker: 'paused' },
} as const satisfies Record<string, RunScenario>;

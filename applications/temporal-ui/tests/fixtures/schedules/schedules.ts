// Stubbed schedules and the gateway handlers that serve them, validated against each operation's
// output schema by the stub, so a drifting fixture throws. The shapes are the ones the gateway
// sends: the typed fields, and the raw `observation` for what the gateway does not name (the spec,
// the action a schedule starts, when it last changed).

import type { StubHandlers } from '../../support/gateway-stub.ts';

export const now = Date.parse('2026-11-20T21:45:00Z');
const second = (milliseconds: number) => ({
  seconds: String(Math.floor(milliseconds / 1000)),
  nanos: 0,
});
const uuid = (number: number) =>
  `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;

export type StubRun = {
  workflowId: string;
  runId: string;
  /** When it started. */
  at: number;
  status: 'completed' | 'failed' | 'running';
};
export type StubSchedule = {
  id: string;
  workflowType: string;
  taskQueue: string;
  paused: boolean;
  /** How `schedule.matching-times` answers for it. */
  calendar: 'daily-02' | 'hourly-15' | 'quarterly-09';
  overlap: 'skip' | 'buffer-one';
  runs: StubRun[];
  /** Workflows it started that are still open. */
  open: number;
  updatedAt: number;
};

const run = (
  workflowId: string,
  number: number,
  at: string,
  status: StubRun['status'],
): StubRun => ({
  workflowId,
  runId: uuid(number),
  at: Date.parse(at),
  status,
});

export const nightly: StubSchedule = {
  id: 'nightly-reconcile',
  workflowType: 'reconcile',
  taskQueue: 'orders',
  paused: false,
  calendar: 'daily-02',
  overlap: 'skip',
  open: 0,
  updatedAt: Date.parse('2026-11-03T11:20:00Z'),
  runs: [
    run('reconcile-2026-11-20', 3, '2026-11-20T02:00:00Z', 'failed'),
    run('reconcile-2026-11-19', 2, '2026-11-19T02:00:00Z', 'failed'),
    run('reconcile-2026-11-18', 1, '2026-11-18T02:00:00Z', 'completed'),
  ],
};
export const hourly: StubSchedule = {
  id: 'hourly-digest',
  workflowType: 'digest',
  taskQueue: 'notifications',
  paused: false,
  calendar: 'hourly-15',
  overlap: 'buffer-one',
  open: 1,
  updatedAt: Date.parse('2026-10-28T08:02:00Z'),
  runs: [
    run('digest-2026-11-20-21', 6, '2026-11-20T21:15:00Z', 'running'),
    run('digest-2026-11-20-20', 5, '2026-11-20T20:15:00Z', 'completed'),
    run('digest-2026-11-20-19', 4, '2026-11-20T19:15:00Z', 'completed'),
  ],
};
export const quarterly: StubSchedule = {
  id: 'quarterly-audit',
  workflowType: 'audit',
  taskQueue: 'compliance',
  paused: true,
  calendar: 'quarterly-09',
  overlap: 'skip',
  open: 0,
  updatedAt: Date.parse('2026-11-12T09:14:00Z'),
  runs: [run('audit-2026-q4', 7, '2026-10-01T09:00:00Z', 'completed')],
};
/** A schedule that has never started a run: the page's named exception for its content height. */
export const neverRun: StubSchedule = {
  id: 'never-run',
  workflowType: 'sweep',
  taskQueue: 'orders',
  paused: false,
  calendar: 'daily-02',
  overlap: 'skip',
  open: 0,
  updatedAt: Date.parse('2026-11-20T20:00:00Z'),
  runs: [],
};
export const all = [nightly, hourly, quarterly];

const statusCode = { running: 1, completed: 2, failed: 3 } as const;

/** The times a schedule would start inside a window. */
export function matchingTimes(
  calendar: StubSchedule['calendar'],
  start: number,
  end: number,
): number[] {
  const out: number[] = [];
  const day = 86_400_000;
  if (!(end > start)) return out;
  if (calendar === 'hourly-15') {
    for (
      let at =
        Math.ceil((start - 15 * 60_000) / 3_600_000) * 3_600_000 + 15 * 60_000;
      at <= end;
      at += 3_600_000
    )
      out.push(at);
  } else if (calendar === 'daily-02') {
    for (
      let at = Math.ceil((start - 2 * 3_600_000) / day) * day + 2 * 3_600_000;
      at <= end;
      at += day
    )
      out.push(at);
  } else {
    for (
      let year = new Date(start).getUTCFullYear();
      year <= new Date(end).getUTCFullYear();
      year += 1
    )
      for (const month of [0, 3, 6, 9]) {
        const at = Date.UTC(year, month, 1, 9, 0);
        if (at >= start && at <= end) out.push(at);
      }
  }
  return out;
}

const spec = (schedule: StubSchedule) =>
  schedule.calendar === 'hourly-15'
    ? {
        interval: [{ interval: { seconds: '3600', nanos: 0 } }],
        timezoneName: '',
      }
    : schedule.calendar === 'daily-02'
      ? {
          structuredCalendar: [
            {
              second: [{ start: 0 }],
              minute: [{ start: 0 }],
              hour: [{ start: 2 }],
              dayOfMonth: [{ start: 1, end: 31 }],
              month: [{ start: 1, end: 12 }],
              dayOfWeek: [{ start: 0, end: 6 }],
            },
          ],
          timezoneName: '',
        }
      : {
          structuredCalendar: [
            {
              minute: [{ start: 0 }],
              hour: [{ start: 9 }],
              dayOfMonth: [{ start: 1 }],
              month: [{ start: 1 }, { start: 4 }, { start: 7 }, { start: 10 }],
            },
          ],
          timezoneName: '',
        };

export const listEntry = (schedule: StubSchedule) => ({
  scheduleId: schedule.id,
  paused: schedule.paused,
  notes: '',
  observation: {
    scheduleId: schedule.id,
    info: {
      spec: spec(schedule),
      workflowType: { name: schedule.workflowType },
      paused: schedule.paused,
      recentActions: [...schedule.runs].reverse().map((entry) => ({
        scheduleTime: second(entry.at),
        actualTime: second(entry.at),
        startWorkflowResult: {
          workflowId: entry.workflowId,
          runId: entry.runId,
        },
        startWorkflowStatus: statusCode[entry.status],
      })),
      futureActionTimes: matchingTimes(
        schedule.calendar,
        now,
        now + 400 * 86_400_000,
      )
        .slice(0, 5)
        .map(second),
    },
  },
});

const names = {
  completed: 'completed',
  failed: 'failed',
  running: 'running',
} as const;

export const describeData = (schedule: StubSchedule) => ({
  conflictToken: Buffer.from(
    `token-${schedule.id}-${schedule.paused}`,
  ).toString('base64'),
  schedule: {
    spec: { timezoneName: 'UTC' },
    policies: {
      overlapPolicy: schedule.overlap,
      overlapPolicyCode: schedule.overlap === 'skip' ? 1 : 2,
      pauseOnFailure: false,
    },
    state: {
      paused: schedule.paused,
      notes: '',
      allowance: { type: 'unlimited' as const },
    },
  },
  info: {
    actionCount: String(schedule.runs.length),
    overlapSkipped: '0',
    missedCatchupWindow: '0',
    bufferDropped: '0',
    bufferSize: '0',
    recentActions: [...schedule.runs].reverse().map((entry) => ({
      type: 'workflow' as const,
      scheduleTime: second(entry.at),
      actualTime: second(entry.at),
      execution: { workflowId: entry.workflowId, runId: entry.runId },
      status: names[entry.status],
      statusCode: statusCode[entry.status],
    })),
    runningWorkflows: Array.from({ length: schedule.open }, (_, index) => ({
      workflowId: `${schedule.id}-open-${index}`,
      runId: uuid(100 + index),
    })),
    futureActionTimes: [],
  },
  observation: {
    schedule: {
      spec: spec(schedule),
      action: {
        startWorkflow: {
          workflowId: `${schedule.workflowType}-`,
          workflowType: { name: schedule.workflowType },
          taskQueue: { name: schedule.taskQueue },
        },
      },
    },
    updateTime: second(schedule.updatedAt),
  },
});

export const listing = (entries: object[], cursor?: string) => ({
  entries,
  ...(cursor === undefined ? {} : { cursor }),
  observation: {},
});

export const notFound = {
  error: {
    code: 'NOT_FOUND',
    message: 'No such schedule.',
    retry: 'do-not-retry',
    outcome: 'not-dispatched',
  },
} as const;

export const accepted = () => ({
  data: { outcome: 'accepted', observation: {} },
});

type Dispatch = 'direct' | 'review-plan-required';
type Support = 'advertised' | 'not-advertised';

/** `connection.capabilities` for each proposed call, with the verdict a test chooses. */
export function capabilities(
  verdict:
    | { dispatch: Dispatch }
    | { capability: 'unsupported' | 'disabled' }
    | { authorization: 'forbidden' },
  support?: Support,
): StubHandlers[string] {
  return (input) => ({
    data: {
      observedAt: Date.now(),
      checks: (input as { checks: { operation: string }[] }).checks.map(
        ({ operation }) => ({
          operation,
          installation: 'installed' as const,
          authorization:
            'authorization' in verdict
              ? ('forbidden' as const)
              : ('allowed' as const),
          ...('authorization' in verdict
            ? {}
            : {
                capability:
                  'capability' in verdict
                    ? {
                        state: verdict.capability,
                        reason: 'The connected server does not support it.',
                      }
                    : {
                        state: 'supported' as const,
                        maturity: 'stable' as const,
                      },
              }),
          ...('dispatch' in verdict ? { dispatch: verdict.dispatch } : {}),
          ...(support === undefined
            ? {}
            : {
                serverSupport: {
                  state: support,
                  source: 'temporal-system-info' as const,
                  serverVersion: '1.30.0',
                },
              }),
        }),
      ),
    },
  });
}

export const digest =
  '9f3ac1d27b6e4508a1f0c3de82b794a65d0e1f7c3b8a2946e5d1c07fa3b86d24';

/**
 * How many times a backfill request would start, counted from the same `matchingTimes` fixture that
 * answers `schedule.matching-times`, so the form's estimate and the plan's cannot disagree. A
 * request that is not a backfill has no estimate.
 */
function estimatedActionsOf(
  request: unknown,
  schedules: StubSchedule[],
): { scheduleId: string; estimatedActions: number } | undefined {
  const { operation, input } = request as {
    operation?: string;
    input?: {
      scheduleId?: string;
      change?: {
        type?: string;
        windows?: {
          start: { seconds: string };
          end: { seconds: string };
        }[];
      };
    };
  };
  if (
    operation !== 'schedule.patch' ||
    input?.change?.type !== 'backfill' ||
    input.scheduleId === undefined
  )
    return undefined;
  const calendar =
    schedules.find((entry) => entry.id === input.scheduleId)?.calendar ??
    'daily-02';
  const estimatedActions = (input.change.windows ?? []).reduce(
    (total, { start, end }) =>
      total +
      matchingTimes(
        calendar,
        Number(start.seconds) * 1000,
        Number(end.seconds) * 1000,
      ).length,
    0,
  );
  return { scheduleId: input.scheduleId, estimatedActions };
}

/** The sealed plan `plan.prepare` and `plan.show` return for whichever request they were given. */
export function planHandlers(
  apply: StubHandlers[string],
  schedules: StubSchedule[] = all,
): StubHandlers {
  const plan = (request: unknown) => {
    const estimate = estimatedActionsOf(request, schedules);
    return {
      version: 1,
      connectionId: 'local',
      request,
      selection: { type: 'exact', count: 1 },
      preconditions:
        estimate === undefined
          ? []
          : [
              {
                resource: {
                  kind: 'schedule',
                  connectionId: 'local',
                  namespace: 'default',
                  scheduleId: estimate.scheduleId,
                },
                estimatedActions: estimate.estimatedActions,
              },
            ],
      preparedAt: Date.now(),
      expiresAt: Date.now() + 5 * 60_000,
      limitations: [],
      digest,
    };
  };
  return {
    'plan.prepare': (input) => ({
      data: plan((input as { request: unknown }).request),
    }),
    'plan.show': (input) => ({ data: (input as { plan: unknown }).plan }),
    'plan.apply': apply,
  };
}

/** The handlers a schedules page needs on a host that allows direct commands. */
export function scheduleHandlers(
  schedules: StubSchedule[] = all,
): StubHandlers {
  return {
    'connection.capabilities': capabilities(
      { dispatch: 'direct' },
      'advertised',
    ),
    'schedule.list': () => ({ data: listing(schedules.map(listEntry)) }),
    'schedule.describe': (input) => {
      const { scheduleId } = input as { scheduleId: string };
      const found = schedules.find((entry) => entry.id === scheduleId);
      return found === undefined ? notFound : { data: describeData(found) };
    },
    'schedule.matching-times': (input) => {
      const { scheduleId, start, end } = input as {
        scheduleId: string;
        start: { seconds: string };
        end: { seconds: string };
      };
      const found = schedules.find((entry) => entry.id === scheduleId);
      return {
        data: {
          times: matchingTimes(
            found?.calendar ?? 'daily-02',
            Number(start.seconds) * 1000,
            Number(end.seconds) * 1000,
          ).map(second),
          observation: {},
        },
      };
    },
  };
}

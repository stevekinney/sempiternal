// The gateway answers the Attention page reads. `attentionStub` returns one handler for every
// operation the page reads (a missing handler makes a test fail loudly), driven by a plain object a
// test changes before it opens the page. Every answer is validated against its operation's output
// schema by the gateway stub.

import {
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

export const namespace = 'default';
const connectionId = 'local';

export const secondsAgo = (seconds: number) => {
  const milliseconds = Date.now() - seconds * 1000;
  return { seconds: String(Math.floor(milliseconds / 1000)), nanos: 0 };
};

const runId = (index: number) =>
  `00000000-0000-4000-8000-${String(index).padStart(12, '0')}`;

export type StubView = { name: string; sinceSeconds?: number };
export type StubSchedule = {
  id: string;
  paused?: boolean;
  /** Statuses of the recent actions, oldest first, as Temporal's workflow status codes. */
  statuses: number[];
  lastActionSecondsAgo?: number;
};
export type StubRamp = {
  name: string;
  buildId: string;
  percentage: number;
  updatedSecondsAgo: number;
};
export type StubBatch = {
  jobId: string;
  done: number;
  total: number;
  startedSecondsAgo: number;
};
export type StubQueue = {
  name: string;
  pollers: number;
  backlog: number;
  ageSeconds?: number;
};
export type StubExecution = {
  workflowId: string;
  type: string;
  /** What `workflow.describe` answers for the exact run, or the error code it fails with. */
  describe: 'closed' | 'open' | 'FORBIDDEN' | 'NOT_FOUND';
};

export type AttentionState = {
  /** `null` means the host has no views directory. */
  views: StubView[] | null;
  failedLastDay: number;
  failedDayBefore: number;
  queues: StubQueue[];
  schedules: StubSchedule[];
  ramps: StubRamp[];
  batches: StubBatch[];
  /** The rows `view.run` returns for recent-failures. */
  enrichment: StubExecution[];
  description: string;
};

export const calmState = (): AttentionState => ({
  views: [
    { name: 'recent-failures', sinceSeconds: 86_400 },
    { name: 'task-issues' },
  ],
  failedLastDay: 0,
  failedDayBefore: 0,
  queues: [{ name: 'orders', pollers: 2, backlog: 0 }],
  schedules: [{ id: 'nightly-reconcile', statuses: [2, 2] }],
  ramps: [],
  batches: [],
  enrichment: [],
  description: 'Order fulfillment',
});

/** All five rows present, with the numbers the prototype draws. */
export const busyState = (): AttentionState => ({
  ...calmState(),
  description: 'Local development server',
  failedLastDay: 9,
  failedDayBefore: 2,
  queues: [
    { name: 'orders', pollers: 2, backlog: 12 },
    { name: 'billing', pollers: 0, backlog: 1240, ageSeconds: 840 },
  ],
  schedules: [
    {
      id: 'nightly-reconcile',
      statuses: [3, 3],
      lastActionSecondsAgo: 3600,
    },
  ],
  ramps: [
    {
      name: 'orders',
      buildId: '2026.11.20',
      percentage: 25,
      updatedSecondsAgo: 2400,
    },
  ],
  batches: [
    {
      jobId: 'terminate-stuck-approvals',
      done: 40,
      total: 60,
      startedSecondsAgo: 360,
    },
  ],
  enrichment: [
    { workflowId: 'retrying-wbnq', type: 'retrying', describe: 'closed' },
    { workflowId: 'coordinator-biller', type: 'biller', describe: 'FORBIDDEN' },
    { workflowId: 'order-ord-006', type: 'order', describe: 'NOT_FOUND' },
    { workflowId: 'order-ord-001', type: 'order', describe: 'open' },
  ],
});

const execution = (workflowId: string, index: number) => ({
  kind: 'workflow-execution' as const,
  connectionId,
  namespace,
  workflowId,
  runId: runId(index),
});

export function attentionStub(
  state: AttentionState,
  options: { names?: readonly string[] } = {},
): StubHandlers {
  const entries = (items: StubExecution[]) =>
    items.map((item, index) => ({
      execution: execution(item.workflowId, index + 1),
      status: 'failed',
      statusCode: 3,
      workflowType: item.type,
      startTime: secondsAgo(600),
      closeTime: secondsAgo(599),
      observation: {},
    }));
  return {
    ...namespaceListHandler(options.names ?? [namespace, 'orders']),
    'namespace.describe': () => ({
      data: {
        namespaceInfo: {
          id: 'id',
          name: namespace,
          description: state.description,
          ownerEmail: '',
          state: 'registered',
          stateCode: 1,
        },
        isGlobal: false,
        historyArchival: { state: 'disabled', stateCode: 2 },
        visibilityArchival: { state: 'disabled', stateCode: 2 },
        observation: {},
      },
    }),
    'workflow.count': (input) => {
      const { query } = (input as { criteria: { query: string } }).criteria;
      const previous = query.includes('StartTime <=');
      return {
        data: {
          count: String(previous ? state.failedDayBefore : state.failedLastDay),
          groups: [],
          observation: {},
        },
      };
    },
    'workflow.search': () => ({
      data: {
        entries: state.queues.map((queue, index) => ({
          execution: execution(`open-${queue.name}`, 100 + index),
          status: 'running',
          statusCode: 1,
          workflowType: 'work',
          startTime: secondsAgo(60),
          observation: { taskQueue: queue.name },
        })),
      },
    }),
    'task-queue.section': (input) => {
      const { queue, section } = input as {
        queue: { taskQueue: string };
        section: 'pollers' | 'statistics';
      };
      const found = state.queues.find((item) => item.name === queue.taskQueue);
      if (section === 'pollers')
        return {
          data: {
            section: 'pollers',
            pollers: Array.from(
              { length: found?.pollers ?? 0 },
              (_, index) => ({
                identity: `worker-${index}`,
                ratePerSecond: 1,
                observation: {},
              }),
            ),
          },
        };
      const statistics = {
        approximateBacklogCount: String(found?.backlog ?? 0),
        ...(found?.ageSeconds === undefined
          ? {}
          : {
              approximateBacklogAge: {
                seconds: String(found.ageSeconds),
                nanos: 0,
              },
            }),
        tasksAddRate: 0,
        tasksDispatchRate: 0,
        rateLimitingActive: false,
        observation: {},
      };
      return {
        data: {
          section: 'statistics',
          state: 'reported',
          statistics,
          byPriority: {},
        },
      };
    },
    'schedule.list': () => ({
      data: {
        entries: state.schedules.map((schedule) => ({
          scheduleId: schedule.id,
          paused: schedule.paused ?? false,
          notes: '',
          observation: {
            scheduleId: schedule.id,
            info: {
              recentActions: schedule.statuses.map((status, index) => ({
                actualTime: secondsAgo(
                  (schedule.lastActionSecondsAgo ?? 7200) +
                    (schedule.statuses.length - 1 - index) * 86_400,
                ),
                startWorkflowStatus: status,
              })),
            },
          },
        })),
        observation: {},
      },
    }),
    'deployment.list': () => ({
      data: {
        entries: state.ramps.map((ramp) => ({
          name: ramp.name,
          routing: {
            current: { type: 'unversioned' },
            ramp: {
              type: 'active',
              target: {
                type: 'version',
                deployment: ramp.name,
                buildId: ramp.buildId,
              },
              percentage: ramp.percentage,
            },
            updatedAt: secondsAgo(ramp.updatedSecondsAgo),
          },
          observation: {},
        })),
        observation: {},
      },
    }),
    'batch.list': () => ({
      data: {
        entries: state.batches.map((batch) => ({
          jobId: batch.jobId,
          state: 'running',
          stateCode: 1,
          startedAt: secondsAgo(batch.startedSecondsAgo),
          observation: {},
        })),
        observation: {},
      },
    }),
    'batch.describe': (input) => {
      const batch = state.batches.find(
        (item) => item.jobId === (input as { jobId: string }).jobId,
      );
      return {
        data: {
          jobId: batch?.jobId ?? '',
          state: 'running',
          stateCode: 1,
          totalOperationCount: String(batch?.total ?? 0),
          completeOperationCount: String(batch?.done ?? 0),
          failureOperationCount: '0',
          target: { type: 'unreported' },
          observation: {},
        },
      };
    },
    'connection.capabilities': (input) => ({
      data: {
        observedAt: Date.now(),
        checks: (input as { checks: { operation: string }[] }).checks.map(
          ({ operation }) =>
            state.views === null
              ? {
                  operation,
                  installation: 'host-configuration-required',
                  authorization: 'not-applicable',
                }
              : {
                  operation,
                  installation: 'installed',
                  authorization: 'allowed',
                  capability: { state: 'supported', maturity: 'stable' },
                  dispatch: 'direct',
                },
        ),
      },
    }),
    'view.list': () => ({
      data: { names: (state.views ?? []).map((view) => view.name) },
    }),
    'view.get': (input) => {
      const view = (state.views ?? []).find(
        (item) => item.name === (input as { name: string }).name,
      );
      return {
        data: {
          name: view?.name ?? 'missing',
          preset: {
            version: 1,
            criteria: { namespace, query: 'ExecutionStatus = "Failed"' },
          },
          ...(view?.sinceSeconds === undefined
            ? {}
            : { sinceSeconds: view.sinceSeconds }),
        },
      };
    },
    'view.run': () => {
      const rows = state.enrichment;
      return {
        data: {
          entries: entries(rows),
          view: {
            name: 'recent-failures',
            preset: {
              version: 1,
              criteria: { namespace, query: 'ExecutionStatus = "Failed"' },
            },
            sinceSeconds: 86_400,
          },
          effectiveQuery: 'ExecutionStatus = "Failed"',
          asOf: Date.now(),
          // The view run describes at most 20 rows, so a longer page carries only that many.
          enriched: rows.slice(0, 20).map((row, index) =>
            row.describe === 'FORBIDDEN' || row.describe === 'NOT_FOUND'
              ? {
                  state: 'unavailable' as const,
                  execution: execution(row.workflowId, index + 1),
                  code: row.describe,
                }
              : {
                  state: 'observed' as const,
                  execution: execution(row.workflowId, index + 1),
                  description: {
                    execution: execution(row.workflowId, index + 1),
                    status: row.describe === 'open' ? 'running' : 'failed',
                    statusCode: row.describe === 'open' ? 1 : 3,
                    workflowType: row.type,
                    startTime: secondsAgo(600),
                    ...(row.describe === 'open'
                      ? {}
                      : { closeTime: secondsAgo(599) }),
                    versioningOverride: { type: 'none' },
                  },
                },
          ),
        },
      };
    },
  };
}

// The gateway answers the Project status page reads: the choices (`worker.list`, `workflow.search`)
// and the snapshot (`connection.status`), which is built from the request's own queues and runs so
// a test can assert what was sampled. Every answer is validated against its output schema.

import {
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

const connectionId = 'local';
export const namespace = 'default';

export const queueNames = [
  'orders',
  'billing',
  'lab',
  'notifications',
  'compliance',
  'search',
];
export const runIds = Array.from(
  { length: 10 },
  (_, index) =>
    `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
);
export const workflowIds = runIds.map((_, index) => `run-${index + 1}`);

export type Doctor =
  'healthy' | 'none' | 'failed' | 'skipped' | 'DEADLINE_EXCEEDED';
export type Scenario = {
  doctor: Doctor;
  /** A child read that fails, by queue name, with the code it fails with. */
  queueFailures: Record<string, string>;
  /** A child read that fails, by workflow id. */
  runFailures: Record<string, string>;
  /** Queue names offered by worker.list. */
  queues: string[];
  /** Queues whose diagnosis also has an Activity row: no pollers, and no statistics reported. */
  activityQueues: string[];
  /** How many of the runs workflow.search offers; none leaves the picker with no run to offer. */
  runs: number;
  /** Added to the observation times so two snapshots differ. */
  clock: number;
};

export const scenario = (overrides: Partial<Scenario> = {}): Scenario => ({
  doctor: 'healthy',
  queueFailures: {},
  runFailures: {},
  queues: queueNames,
  activityQueues: [],
  runs: runIds.length,
  clock: 0,
  ...overrides,
});

const pass = (message: string) => ({ status: 'pass' as const, message });
const skip = (message: string) => ({ status: 'skip' as const, message });
const doctorData = (failed: boolean) => ({
  ok: !failed,
  checks: {
    connectivity: failed
      ? {
          status: 'fail' as const,
          message: 'The address refused the connection.',
        }
      : pass('Connected to 127.0.0.1:7233 in 4 ms'),
    tls: skip('TLS is off for this profile'),
    auth: skip('The profile has no credential'),
    namespace: failed
      ? skip('Not checked after a failed connection')
      : pass('Read namespace default'),
    codec: failed
      ? skip('Not checked after a failed connection')
      : pass('A synthetic payload survived encode and decode'),
  },
});

/** Doctor answered, but no check could run: every one is skipped, so none passed and none failed. */
const skippedDoctorData = () => ({
  ok: true,
  checks: {
    connectivity: skip('Not checked for this profile'),
    tls: skip('TLS is off for this profile'),
    auth: skip('The profile has no credential'),
    namespace: skip('Not checked for this profile'),
    codec: skip('Not checked for this profile'),
  },
});

const reference = (taskQueue: string) => ({
  kind: 'task-queue' as const,
  connectionId,
  namespace,
  taskQueue,
});

function diagnosis(taskQueue: string, activity = false) {
  const stuck = taskQueue === 'billing';
  return {
    queue: reference(taskQueue),
    observedAt: Date.now(),
    rows: [
      {
        queue: { ...reference(taskQueue), taskType: 'workflow' as const },
        samples: [
          {
            observedAt: Date.now(),
            statistics: {
              state: 'reported' as const,
              data: {
                approximateBacklogCount: stuck ? '1240' : '12',
                approximateBacklogAge: {
                  seconds: stuck ? '840' : '3',
                  nanos: 0,
                },
                tasksAddRate: 0,
                tasksDispatchRate: 0,
                rateLimitingActive: false,
              },
            },
            pollers: {
              state: 'reported' as const,
              data: { count: stuck ? 0 : 2, versionKnownCount: 0 },
            },
            configuration: { state: 'unreported' as const },
            routing: { state: 'unreported' as const },
            versions: { state: 'unreported' as const },
          },
        ],
        findings: [],
      },
      ...(activity
        ? [
            {
              queue: {
                ...reference(taskQueue),
                taskType: 'activity' as const,
              },
              samples: [
                {
                  observedAt: Date.now(),
                  statistics: { state: 'unreported' as const },
                  pollers: {
                    state: 'reported' as const,
                    data: { count: 0, versionKnownCount: 0 },
                  },
                  configuration: { state: 'unreported' as const },
                  routing: { state: 'unreported' as const },
                  versions: { state: 'unreported' as const },
                },
              ],
              findings: [],
            },
          ]
        : []),
    ],
    followUps: [],
    summary: stuck
      ? 'No poller has asked for work recently, and 1,240 tasks are waiting.'
      : 'Two pollers are asking for work and the backlog of 12 tasks is draining.',
  };
}

const unavailable = (at: number, code: string) => ({
  state: 'unavailable' as const,
  observedAt: at,
  code,
});

export function statusHandlers(state: Scenario): StubHandlers {
  return {
    ...namespaceListHandler([namespace, 'orders']),
    'worker.list': () => ({
      data: {
        entries: state.queues.flatMap((taskQueue, index) => [
          {
            workerInstanceKey: `worker-${index}`,
            workerIdentity: `identity-${index}`,
            taskQueue,
            status: 'running',
            statusCode: 1,
            observation: {},
          },
          // A second worker on the same queue, so the choices hold each queue once.
          {
            workerInstanceKey: `worker-${index}-b`,
            workerIdentity: `identity-${index}-b`,
            taskQueue,
            status: 'running',
            statusCode: 1,
            observation: {},
          },
        ]),
        observation: {},
      },
    }),
    'workflow.search': () => ({
      data: {
        entries: runIds.slice(0, state.runs).map((runId, index) => ({
          execution: {
            kind: 'workflow-execution' as const,
            connectionId,
            namespace,
            workflowId: workflowIds[index] ?? '',
            runId,
          },
          status: 'completed',
          statusCode: 2,
          workflowType: 'order',
          observation: {},
        })),
      },
    }),
    'connection.status': (input) => {
      const request = input as {
        queues: { taskQueue: string }[];
        executions: { workflowId: string; runId: string }[];
      };
      const base = Date.now() + state.clock;
      let step = 0;
      const at = () => base + step++ * 10;
      const connectionAt = at();
      return {
        data: {
          namespace,
          startedAt: base - 5,
          completedAt: base + 400 + state.clock,
          connection:
            state.doctor === 'none'
              ? {
                  state: 'host-configuration-required' as const,
                  observedAt: connectionAt,
                }
              : state.doctor === 'DEADLINE_EXCEEDED'
                ? unavailable(connectionAt, 'DEADLINE_EXCEEDED')
                : {
                    state: 'observed' as const,
                    observedAt: connectionAt,
                    data:
                      state.doctor === 'skipped'
                        ? skippedDoctorData()
                        : doctorData(state.doctor === 'failed'),
                  },
          queues: request.queues.map(({ taskQueue }) => {
            const code = state.queueFailures[taskQueue];
            const observedAt = at();
            return {
              queue: reference(taskQueue),
              observation:
                code === undefined
                  ? {
                      state: 'observed' as const,
                      observedAt,
                      data: diagnosis(
                        taskQueue,
                        state.activityQueues.includes(taskQueue),
                      ),
                    }
                  : unavailable(observedAt, code),
            };
          }),
          executions: request.executions.map(({ workflowId, runId }) => {
            const code = state.runFailures[workflowId];
            const observedAt = at();
            const execution = {
              kind: 'workflow-execution' as const,
              connectionId,
              namespace,
              workflowId,
              runId,
            };
            return {
              execution,
              observation:
                code === undefined
                  ? {
                      state: 'observed' as const,
                      observedAt,
                      data: {
                        execution,
                        status: 'completed',
                        workflowType: 'order',
                        startTime: { seconds: '1795600000', nanos: 0 },
                        closeTime: { seconds: '1795600060', nanos: 0 },
                      },
                    }
                  : unavailable(observedAt, code),
            };
          }),
        },
      };
    },
  };
}

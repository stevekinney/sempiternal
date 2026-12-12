// Stubbed task queues, workers, diagnoses, telemetry and fleets, and the gateway handlers that
// serve them. The stub validates every answer against its operation's output schema, so a fixture
// that drifts from the contract throws. The shapes are the ones the gateway sends; the numbers are
// examples. Every time is read against `now`, which a spec fixes with `page.clock.setFixedTime`.

import type { StubAnswer, StubHandlers } from '../../support/gateway-stub.ts';

export const connectionId = 'local';
export const namespace = 'default';
export const now = Date.parse('2026-11-21T21:42:10Z');

const second = (milliseconds: number) => ({
  seconds: String(Math.floor(milliseconds / 1000)),
  nanos: 0,
});
const duration = (seconds: number) => ({ seconds: String(seconds), nanos: 0 });

export type TaskType = 'workflow' | 'activity' | 'nexus';
const reference = (taskQueue: string) => ({
  kind: 'task-queue' as const,
  connectionId,
  namespace,
  taskQueue,
});
const queueOf = (taskQueue: string, taskType: TaskType) => ({
  ...reference(taskQueue),
  taskType,
});

// ---------------------------------------------------------------------------------------------
// Workers

export type StubWorker = {
  key: string;
  identity: string;
  taskQueue: string;
  build: string;
  deployment: string;
  /** Seconds since its last heartbeat. */
  heartbeatAgo: number;
  workflow: { used: number; available: number };
  activity: { used: number; available: number };
  cpu: number;
  memory: number;
  status?: 'running' | 'shutting-down' | 'shutdown';
  /** The registry lists it but its heartbeat carries no slots or host facts. */
  bare?: boolean;
};

export const lab1: StubWorker = {
  key: 'worker@lab-1',
  identity: 'worker@lab',
  taskQueue: 'orders',
  build: '2026.11.20',
  deployment: 'order-service',
  heartbeatAgo: 4,
  workflow: { used: 1, available: 7 },
  activity: { used: 10, available: 0 },
  cpu: 0.95,
  memory: 0.64,
};
export const lab2: StubWorker = {
  key: 'worker@lab-2',
  identity: 'worker@lab',
  taskQueue: 'orders',
  build: '2026.11.13',
  deployment: 'order-service',
  heartbeatAgo: 6,
  workflow: { used: 1, available: 7 },
  activity: { used: 10, available: 0 },
  cpu: 0.91,
  memory: 0.58,
};
export const billing7: StubWorker = {
  key: 'billing-7',
  identity: 'payments@host-7',
  taskQueue: 'billing',
  build: '2026.11.13',
  deployment: 'billing-service',
  heartbeatAgo: 183,
  workflow: { used: 0, available: 0 },
  activity: { used: 0, available: 0 },
  cpu: 0,
  memory: 0,
};
export const bareWorker: StubWorker = {
  key: 'edge-1',
  identity: 'edge@host-1',
  taskQueue: 'edge',
  build: '2026.11.13',
  deployment: 'edge',
  heartbeatAgo: 9,
  workflow: { used: 0, available: 0 },
  activity: { used: 0, available: 0 },
  cpu: 0,
  memory: 0,
  bare: true,
};
/** Polls workflow tasks only: its heartbeat reports an Activity pool of no slots at all. */
export const workflowOnly: StubWorker = {
  key: 'flow-1',
  identity: 'flow@host-1',
  taskQueue: 'flow',
  build: '2026.11.13',
  deployment: 'flow-service',
  heartbeatAgo: 5,
  workflow: { used: 2, available: 6 },
  activity: { used: 0, available: 0 },
  cpu: 0.2,
  memory: 0.3,
};
export const registry = [billing7, lab1, lab2];

const workerFields = (worker: StubWorker) => ({
  workerInstanceKey: worker.key,
  workerIdentity: worker.identity,
  taskQueue: worker.taskQueue,
  status: worker.status ?? ('running' as const),
  statusCode: 1,
  startTime: second(now - 3_600_000),
});
const versionOf = (worker: StubWorker) => ({
  deploymentName: worker.deployment,
  buildId: worker.build,
});

export const workerSummary = (worker: StubWorker) => ({
  ...workerFields(worker),
  observation: { deploymentVersion: versionOf(worker) },
});

export const workerListing = (workers: StubWorker[], cursor?: string) => ({
  entries: workers.map(workerSummary),
  ...(cursor === undefined ? {} : { cursor }),
  observation: {},
});

export function workerDescription(worker: StubWorker) {
  const observation = {
    ...workerFields(worker),
    deploymentVersion: versionOf(worker),
    ...(worker.bare
      ? {}
      : {
          workflowTaskSlotsInfo: {
            currentUsedSlots: worker.workflow.used,
            currentAvailableSlots: worker.workflow.available,
          },
          activityTaskSlotsInfo: {
            currentUsedSlots: worker.activity.used,
            currentAvailableSlots: worker.activity.available,
          },
          hostInfo: {
            currentHostCpuUsage: worker.cpu,
            currentHostMemUsage: worker.memory,
          },
        }),
  };
  return {
    heartbeat: {
      ...workerFields(worker),
      heartbeatTime: second(now - worker.heartbeatAgo * 1000),
      elapsedSinceLastHeartbeat: duration(worker.heartbeatAgo),
      observation,
    },
    observation: {},
  };
}

export const notFound = {
  error: {
    code: 'NOT_FOUND' as const,
    message: 'The worker is not in the registry.',
    retry: 'do-not-retry' as const,
    outcome: 'not-dispatched' as const,
  },
};
export const failure = (
  code: 'FORBIDDEN' | 'UNAVAILABLE' | 'UNSUPPORTED' | 'DEADLINE_EXCEEDED',
  message: string,
): StubAnswer => ({
  error: {
    code,
    message,
    retry: code === 'UNAVAILABLE' ? 'safe-to-retry' : 'do-not-retry',
    outcome: 'not-dispatched',
  },
});

/** The handlers for the workers pages: the registry, and a description for each worker it lists. */
export function workerHandlers(workers: StubWorker[] = registry): StubHandlers {
  return {
    'worker.list': () => ({ data: workerListing(workers) }),
    'worker.describe': (input) => {
      const { workerInstanceKey } = input as { workerInstanceKey: string };
      const found = workers.find((worker) => worker.key === workerInstanceKey);
      return found === undefined
        ? notFound
        : { data: workerDescription(found) };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Queue sections

export type StubQueue = {
  name: string;
  taskType: TaskType;
  /** Absent when the server reports no statistics. */
  statistics?:
    | {
        backlog: string;
        /** Seconds the oldest task has waited; absent when the server says nothing. */
        age?: number;
        added: number;
        dispatched: number;
        rateLimitingActive?: boolean;
      }
    | undefined;
  pollers: {
    identity: string;
    build?: string;
    deployment?: string;
    ago: number;
  }[];
  routing:
    | { kind: 'unversioned' }
    | {
        kind: 'version';
        deployment: string;
        build: string;
        ramp?: { build: string; percent: number };
      };
  rateLimit?: number;
  partitions: number;
};

const labPollers = [
  {
    identity: 'worker@lab',
    build: '2026.11.20',
    deployment: 'order-service',
    ago: 1,
  },
  {
    identity: 'worker@lab',
    build: '2026.11.13',
    deployment: 'order-service',
    ago: 2,
  },
];

export const ordersWorkflow: StubQueue = {
  name: 'orders',
  taskType: 'workflow',
  statistics: { backlog: '0', added: 2.4, dispatched: 2.4 },
  pollers: labPollers,
  routing: {
    kind: 'version',
    deployment: 'order-service',
    build: '2026.11.13',
    ramp: { build: '2026.11.20', percent: 25 },
  },
  partitions: 4,
};
export const ordersActivity: StubQueue = {
  name: 'orders',
  taskType: 'activity',
  statistics: { backlog: '1240', age: 38, added: 31, dispatched: 18 },
  pollers: labPollers,
  routing: ordersWorkflow.routing,
  partitions: 4,
};
export const billingWorkflow: StubQueue = {
  name: 'billing',
  taskType: 'workflow',
  statistics: { backlog: '1240', age: 180, added: 4.1, dispatched: 0 },
  pollers: [],
  routing: {
    kind: 'version',
    deployment: 'billing-service',
    build: '2026.11.13',
  },
  partitions: 4,
};
export const unreportedWorkflow: StubQueue = {
  name: 'quiet',
  taskType: 'workflow',
  statistics: undefined,
  pollers: [{ identity: 'quiet@host-2', ago: 3 }],
  routing: { kind: 'unversioned' },
  partitions: 4,
};
export const queues = [
  ordersWorkflow,
  ordersActivity,
  billingWorkflow,
  unreportedWorkflow,
];

const target = (routing: StubQueue['routing']) =>
  routing.kind === 'unversioned'
    ? { type: 'unversioned' as const }
    : {
        type: 'version' as const,
        deployment: routing.deployment,
        buildId: routing.build,
      };

export function sectionAnswer(queue: StubQueue, section: string) {
  switch (section) {
    case 'statistics': {
      const stats = queue.statistics;
      return stats === undefined
        ? { section, state: 'unreported', byPriority: {} }
        : {
            section,
            state: 'reported',
            statistics: {
              approximateBacklogCount: stats.backlog,
              ...(stats.age === undefined
                ? {}
                : { approximateBacklogAge: duration(stats.age) }),
              tasksAddRate: stats.added,
              tasksDispatchRate: stats.dispatched,
              rateLimitingActive: stats.rateLimitingActive ?? false,
              observation: {},
            },
            byPriority: {},
          };
    }
    case 'pollers':
      return {
        section,
        pollers: queue.pollers.map((poller) => ({
          identity: poller.identity,
          lastAccessTime: second(now - poller.ago * 1000),
          ratePerSecond: 100_000,
          observation:
            poller.build === undefined
              ? {}
              : {
                  deploymentOptions: {
                    deploymentName: poller.deployment ?? '',
                    buildId: poller.build,
                    workerVersioningMode: 1,
                  },
                },
        })),
      };
    case 'routing':
      return {
        section,
        current: target(queue.routing),
        ramp:
          queue.routing.kind === 'version' && queue.routing.ramp
            ? {
                type: 'active',
                target: {
                  type: 'version',
                  deployment: queue.routing.deployment,
                  buildId: queue.routing.ramp.build,
                },
                percentage: queue.routing.ramp.percent,
              }
            : { type: 'inactive' },
      };
    default:
      return queue.rateLimit === undefined
        ? {
            section: 'configuration',
            state: 'reported',
            configuration: {
              queueRateLimit: { mode: 'default' },
              fairnessKeysRateLimitDefault: { mode: 'default' },
              fairnessWeightOverrides: {},
            },
          }
        : {
            section: 'configuration',
            state: 'reported',
            configuration: {
              queueRateLimit: {
                mode: 'limited',
                requestsPerSecond: queue.rateLimit,
              },
              fairnessKeysRateLimitDefault: { mode: 'default' },
              fairnessWeightOverrides: {},
            },
            effectiveRateLimit: {
              requestsPerSecond: queue.rateLimit,
              source: 'api',
              sourceCode: 1,
            },
          };
  }
}

export const partitionsAnswer = (queue: StubQueue) => ({
  activityTaskQueuePartitions: Array.from(
    { length: queue.partitions },
    (_, i) => ({
      key: String(i),
      ownerHostName: 'matching-1',
    }),
  ),
  workflowTaskQueuePartitions: Array.from(
    { length: queue.partitions },
    (_, i) => ({
      key: String(i),
      ownerHostName: 'matching-1',
    }),
  ),
});

// ---------------------------------------------------------------------------------------------
// Capabilities

export type Installed = 'installed' | 'not-installed' | 'forbidden';
export function capabilityHandler(options: {
  telemetry?: Installed;
  fleet?: Installed;
}): StubHandlers[string] {
  const entry = (operation: string, state: Installed) =>
    state === 'not-installed'
      ? {
          operation,
          installation: 'unknown-operation' as const,
          authorization: 'not-applicable' as const,
        }
      : {
          operation,
          installation: 'installed' as const,
          authorization:
            state === 'forbidden'
              ? ('forbidden' as const)
              : ('allowed' as const),
          ...(state === 'forbidden'
            ? {}
            : {
                capability: {
                  state: 'supported' as const,
                  maturity: 'stable' as const,
                },
                dispatch: 'direct' as const,
              }),
        };
  return (input) => ({
    data: {
      observedAt: now,
      checks: (input as { checks: { operation: string }[] }).checks.map(
        ({ operation }) =>
          entry(
            operation,
            operation === 'task-queue.telemetry'
              ? (options.telemetry ?? 'installed')
              : (options.fleet ?? 'installed'),
          ),
      ),
    },
  });
}

// ---------------------------------------------------------------------------------------------
// Telemetry

export type TelemetryHost =
  'reports' | 'silent' | 'outside' | 'denied' | 'refused';
export const exampleLimits = {
  cpuUtilization: 0.85,
  memoryUtilization: 0.8,
  downstreamLatencyP95Ms: 1500,
};
export const metricsFor = (observedAt: number, busy: boolean) => ({
  source: 'Metrics source',
  observedAt,
  scheduleToStartP95Ms: busy ? 41_000 : 180,
  availableSlots: busy ? 0 : 6,
  usedSlots: busy ? 20 : 2,
  cpuUtilization: busy ? 0.93 : 0.34,
  memoryUtilization: busy ? 0.61 : 0.3,
  ...(busy
    ? { activityExecutionP95Ms: 2100, downstreamLatencyP95Ms: 1840 }
    : {}),
  limits: exampleLimits,
});

export function telemetryAnswer(
  host: TelemetryHost,
  input: { queue: { taskType: TaskType }; from: number; to: number },
): StubAnswer {
  if (host === 'silent') return { data: { state: 'unreported' } };
  if (host === 'outside')
    return { data: { state: 'unavailable', code: 'INVALID_RESPONSE' } };
  if (host === 'denied')
    return { data: { state: 'unavailable', code: 'FORBIDDEN' } };
  if (host === 'refused')
    return failure('FORBIDDEN', 'You may not read telemetry for this queue.');
  return {
    data: {
      state: 'reported',
      data: metricsFor(input.to - 4000, input.queue.taskType === 'activity'),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Diagnosis

export type Scenario =
  | 'saturated'
  | 'stuck'
  | 'limited'
  | 'steady'
  | 'routed'
  | 'thin'
  | 'denied'
  | 'failed'
  | 'grown';

type Section =
  | 'statistics'
  | 'pollers'
  | 'configuration'
  | 'routing'
  | 'versions'
  | 'telemetry'
  | 'workers';
type Obs<Data> =
  | { state: 'reported'; data: Data }
  | { state: 'unreported' }
  | { state: 'unavailable'; code: string };
type Tgt =
  | { type: 'unversioned' }
  | { type: 'version'; deployment: string; buildId: string };
type Sample = {
  observedAt: number;
  statistics: Obs<{
    approximateBacklogCount: string;
    approximateBacklogAge?: { seconds: string; nanos: number };
    tasksAddRate: number;
    tasksDispatchRate: number;
    rateLimitingActive: boolean;
  }>;
  pollers: Obs<{ count: number; versionKnownCount: number }>;
  configuration: Obs<{
    configuredRequestsPerSecond?: number;
    effectiveRequestsPerSecond?: number;
    source?: 'api';
  }>;
  routing: Obs<{
    current: Tgt;
    ramp:
      | { type: 'inactive' }
      | { type: 'active'; target: Tgt; percentage: number };
  }>;
  versions: Obs<{ target: Tgt; count: number; unknownPollers: number }[]>;
};
type Finding = {
  code:
    | 'no-recent-pollers'
    | 'backlog-growing'
    | 'backlog-aging'
    | 'rate-limit-configured'
    | 'rate-limit-active'
    | 'routed-build-no-pollers'
    | 'insufficient-evidence'
    | 'slots-exhausted'
    | 'resource-limit-reached'
    | 'downstream-latency-limit-exceeded';
  summary: string;
  evidence: { sample: number; section: Section }[];
  nextCheck?: string;
};

const ordersTarget = (buildId: string): Tgt => ({
  type: 'version',
  deployment: 'order-service',
  buildId,
});
const billingTarget: Tgt = {
  type: 'version',
  deployment: 'billing-service',
  buildId: '2026.11.13',
};
const stats = (
  backlog: string,
  age: number | undefined,
  added: number,
  dispatched: number,
  rateLimitingActive = false,
): Sample['statistics'] => ({
  state: 'reported',
  data: {
    approximateBacklogCount: backlog,
    ...(age === undefined ? {} : { approximateBacklogAge: duration(age) }),
    tasksAddRate: added,
    tasksDispatchRate: dispatched,
    rateLimitingActive,
  },
});
const normal = (observedAt: number, over: Partial<Sample> = {}): Sample => ({
  observedAt,
  statistics: stats('0', undefined, 4.2, 4.2),
  pollers: { state: 'reported', data: { count: 2, versionKnownCount: 2 } },
  configuration: { state: 'unreported' },
  routing: {
    state: 'reported',
    data: {
      current: ordersTarget('2026.11.13'),
      ramp: {
        type: 'active',
        target: ordersTarget('2026.11.20'),
        percentage: 25,
      },
    },
  },
  versions: {
    state: 'reported',
    data: [
      { target: ordersTarget('2026.11.13'), count: 1, unknownPollers: 0 },
      { target: ordersTarget('2026.11.20'), count: 1, unknownPollers: 0 },
    ],
  },
  ...over,
});
const denial = (observedAt: number, code = 'FORBIDDEN'): Sample => {
  const gone = { state: 'unavailable' as const, code };
  return {
    observedAt,
    statistics: gone,
    pollers: gone,
    configuration: gone,
    routing: gone,
    versions: gone,
  };
};

const whole = (value: string) => Number(value);

function findingsFor(
  samples: Sample[],
  telemetry?: Obs<ReturnType<typeof metricsFor>>,
): Finding[] {
  const last = samples.length - 1;
  const current = samples[last]!;
  const first = samples[0]!;
  const found: Finding[] = [];
  if (current.pollers.state === 'reported' && current.pollers.data.count === 0)
    found.push({
      code: 'no-recent-pollers',
      summary: 'Temporal reported zero recent pollers for this task type.',
      evidence: [{ sample: last, section: 'pollers' }],
      nextCheck:
        'Check whether the Workers are running and polling this queue and task type.',
    });
  if (
    last > 0 &&
    first.statistics.state === 'reported' &&
    current.statistics.state === 'reported'
  ) {
    const before = first.statistics.data;
    const after = current.statistics.data;
    const evidence: Finding['evidence'] = [
      { sample: 0, section: 'statistics' },
      { sample: last, section: 'statistics' },
    ];
    if (
      whole(after.approximateBacklogCount) >
      whole(before.approximateBacklogCount)
    )
      found.push({
        code: 'backlog-growing',
        summary: `Approximate backlog increased from ${before.approximateBacklogCount} to ${after.approximateBacklogCount} tasks.`,
        evidence,
        nextCheck:
          'Compare schedule-to-start delay, execution slots, and dispatch limits before changing capacity.',
      });
    if (
      before.approximateBacklogAge &&
      after.approximateBacklogAge &&
      after.approximateBacklogAge.seconds !==
        before.approximateBacklogAge.seconds &&
      whole(after.approximateBacklogCount) > 0
    )
      found.push({
        code: 'backlog-aging',
        summary:
          'The approximate age of the backlog increased between samples.',
        evidence,
        nextCheck:
          'Inspect the oldest waiting task and its routing before changing capacity.',
      });
  }
  if (
    current.configuration.state === 'reported' &&
    current.configuration.data.configuredRequestsPerSecond !== undefined
  )
    found.push({
      code: 'rate-limit-configured',
      summary: `Temporal reported a configured queue limit of ${current.configuration.data.configuredRequestsPerSecond} tasks per second.`,
      evidence: [{ sample: last, section: 'configuration' }],
      nextCheck:
        'Check whether dispatch is consistently reaching the effective limit.',
    });
  if (
    current.statistics.state === 'reported' &&
    current.statistics.data.rateLimitingActive
  )
    found.push({
      code: 'rate-limit-active',
      summary: 'Temporal reported active dispatch rate limiting.',
      evidence: [{ sample: last, section: 'statistics' }],
      nextCheck:
        'Inspect effective queue and fairness limits before changing Worker count.',
    });
  if (current.versions.state === 'reported')
    for (const { target: version, count, unknownPollers } of current.versions
      .data) {
      if (version.type === 'unversioned' || count !== 0 || unknownPollers !== 0)
        continue;
      found.push({
        code: 'routed-build-no-pollers',
        summary: `Routing includes ${version.type === 'version' ? `${version.deployment}/${version.buildId}` : ''}, and Temporal reported no matching recent pollers in this observation.`,
        evidence: [{ sample: last, section: 'versions' }],
        nextCheck:
          'Inspect the target build and confirm its Workers are polling this task type.',
      });
    }
  const waiting =
    current.statistics.state === 'reported' &&
    whole(current.statistics.data.approximateBacklogCount) > 0;
  if (waiting && telemetry?.state === 'reported') {
    const metrics = telemetry.data;
    const proof: Finding['evidence'] = [
      { sample: last, section: 'telemetry' },
      { sample: last, section: 'statistics' },
    ];
    if (metrics.availableSlots === 0 && metrics.usedSlots > 0)
      found.push({
        code: 'slots-exhausted',
        summary:
          'The telemetry source reported all execution slots in use while work was waiting.',
        evidence: proof,
        nextCheck:
          'Check CPU, memory, and Activity execution or downstream latency to choose the capacity change.',
      });
    const { limits } = metrics;
    const reached = (['cpuUtilization', 'memoryUtilization'] as const).filter(
      (field) => metrics[field] >= limits[field],
    );
    if (reached.length)
      found.push({
        code: 'resource-limit-reached',
        summary: `Worker ${reached.map((field) => (field === 'cpuUtilization' ? 'CPU' : 'memory')).join(' and ')} reached the host's utilization limit while work was waiting.`,
        evidence: proof,
        nextCheck:
          'Check how utilization changes with load and review per-Worker resources before raising slot limits.',
      });
    if ((metrics.downstreamLatencyP95Ms ?? 0) > limits.downstreamLatencyP95Ms)
      found.push({
        code: 'downstream-latency-limit-exceeded',
        summary:
          'Downstream P95 latency exceeded the host limit while work was waiting.',
        evidence: proof,
        nextCheck:
          'Investigate the downstream dependency before increasing Activity concurrency.',
      });
  }
  const missing: Section[] = [
    ...(current.statistics.state !== 'reported'
      ? (['statistics'] as const)
      : []),
    ...(current.pollers.state !== 'reported' ? (['pollers'] as const) : []),
    ...(current.versions.state !== 'reported' ||
    current.versions.data.some((entry) => entry.unknownPollers > 0)
      ? (['versions'] as const)
      : []),
  ];
  if (missing.length || !found.length)
    found.push({
      code: 'insufficient-evidence',
      summary: missing.length
        ? `The available observations cannot answer every capacity question (${missing.join(', ')}).`
        : 'These observations do not establish a capacity bottleneck.',
      evidence: (missing.length ? missing : (['statistics'] as Section[])).map(
        (section) => ({
          sample: last,
          section,
        }),
      ),
      nextCheck: missing.length
        ? 'Inspect each missing observation for an access error, an unavailable server feature, or absent poller version metadata.'
        : last > 0
          ? 'Check schedule-to-start delay, Worker slot utilization, and Activity latency for this task type.'
          : 'Take a second sample to distinguish a snapshot from a trend.',
    });
  return found;
}

function samplesFor(
  taskType: TaskType,
  queue: string,
  scenario: Scenario,
  interval: number,
): Sample[] {
  const offsets = interval > 0 ? [0, interval + 40] : [0];
  return offsets.map((offset, index): Sample => {
    const at = now + offset;
    if (scenario === 'denied' && taskType === 'activity') return denial(at);
    if (scenario === 'thin')
      return {
        observedAt: at,
        statistics: { state: 'unreported' },
        pollers: { state: 'unavailable', code: 'UNAVAILABLE' },
        configuration: { state: 'unreported' },
        routing: { state: 'unavailable', code: 'FORBIDDEN' },
        versions: { state: 'unavailable', code: 'FORBIDDEN' },
      };
    if (scenario === 'stuck' || queue === 'billing')
      return normal(at, {
        statistics: stats('1240', 180, 12, 0),
        pollers: {
          state: 'reported',
          data: { count: 0, versionKnownCount: 0 },
        },
        routing: {
          state: 'reported',
          data: { current: billingTarget, ramp: { type: 'inactive' } },
        },
        versions: {
          state: 'reported',
          data: [{ target: billingTarget, count: 0, unknownPollers: 0 }],
        },
      });
    if (scenario === 'routed')
      return normal(at, {
        statistics: stats('86', 12, 9, 8),
        versions: {
          state: 'reported',
          data: [
            { target: ordersTarget('2026.11.13'), count: 0, unknownPollers: 2 },
            { target: ordersTarget('2026.11.20'), count: 0, unknownPollers: 0 },
          ],
        },
        pollers: {
          state: 'reported',
          data: { count: 2, versionKnownCount: 0 },
        },
      });
    if (taskType === 'nexus')
      return normal(at, {
        statistics: stats('0', undefined, 0.2, 0.2),
        routing: {
          state: 'reported',
          data: {
            current: { type: 'unversioned' },
            ramp: { type: 'inactive' },
          },
        },
        versions: {
          state: 'reported',
          data: [
            { target: { type: 'unversioned' }, count: 1, unknownPollers: 0 },
          ],
        },
        pollers: {
          state: 'reported',
          data: { count: 1, versionKnownCount: 1 },
        },
      });
    if (taskType === 'workflow') return normal(at);
    const grew = interval > 0 && scenario !== 'steady';
    const limited = scenario === 'limited';
    return normal(at, {
      statistics: stats(
        grew && index === 1 ? '1310' : '1240',
        grew && index === 1 ? 41 : 38,
        limited ? 50 : 31,
        limited ? 50 : 22,
        limited,
      ),
      configuration: {
        state: 'reported',
        data: limited
          ? {
              configuredRequestsPerSecond: 50,
              effectiveRequestsPerSecond: 50,
              source: 'api',
            }
          : scenario === 'steady'
            ? {
                configuredRequestsPerSecond: 500,
                effectiveRequestsPerSecond: 500,
                source: 'api',
              }
            : {},
      },
    });
  });
}

type Entry = {
  workerInstanceKey: string;
  status: 'running' | 'shutting-down' | 'shutdown' | 'unspecified' | 'unknown';
  heartbeatTime?: { seconds: string; nanos: number };
  slotsAvailable?: number;
  slotsUsed?: number;
  cpuUtilization?: number;
  memoryUtilization?: number;
  detailUnavailable?: string;
};
function workersFor(
  taskType: TaskType,
  queue: string,
  scenario: Scenario,
): Obs<{ hasMore: boolean; entries: Entry[] }> {
  if (scenario === 'thin') return { state: 'unavailable', code: 'UNSUPPORTED' };
  if (scenario === 'stuck' || queue === 'billing')
    return {
      state: 'reported',
      data: {
        hasMore: false,
        entries: [
          {
            workerInstanceKey: 'billing-7',
            status: 'running',
            heartbeatTime: second(now - 183_000),
          },
        ],
      },
    };
  if (taskType === 'nexus')
    return { state: 'reported', data: { hasMore: false, entries: [] } };
  const kind = taskType === 'activity' ? 'activity' : 'workflow';
  const entries: Entry[] = [lab1, lab2].map((worker) => ({
    workerInstanceKey: worker.key,
    status: 'running',
    heartbeatTime: second(now - worker.heartbeatAgo * 1000),
    slotsUsed: worker[kind].used,
    slotsAvailable: worker[kind].available,
    cpuUtilization: worker.cpu,
    memoryUtilization: worker.memory,
  }));
  if (scenario === 'saturated' && taskType === 'activity') {
    entries[1] = {
      workerInstanceKey: lab2.key,
      status: 'running',
      detailUnavailable: 'FORBIDDEN',
    };
    const { slotsAvailable: _gone, ...first } = entries[0]!;
    entries[0] = first;
    return { state: 'reported', data: { hasMore: true, entries } };
  }
  return { state: 'reported', data: { hasMore: false, entries } };
}

/** The report `task-queue.diagnose` returns for a request, in the scenario a test chooses. */
export function diagnosisAnswer(
  scenario: Scenario,
  telemetry: TelemetryHost | 'none',
  input: {
    queue: { taskQueue: string };
    taskType?: TaskType;
    sampleIntervalMs?: number;
  },
): StubAnswer {
  if (scenario === 'failed')
    return failure(
      'DEADLINE_EXCEEDED',
      'The read ran out of time before every observation finished.',
    );
  const queue = input.queue.taskQueue;
  const interval = input.sampleIntervalMs ?? 0;
  const types: TaskType[] =
    input.taskType === undefined ? ['workflow', 'activity'] : [input.taskType];
  const rows = types.map((taskType) => {
    const samples = samplesFor(taskType, queue, scenario, interval);
    const denied = scenario === 'denied' && taskType === 'activity';
    const to = samples[samples.length - 1]!.observedAt;
    const observation =
      denied || telemetry === 'none' || telemetry === 'refused'
        ? undefined
        : (
            telemetryAnswer(telemetry, {
              queue: { taskType },
              from: to - 60_000,
              to,
            }) as { data: never }
          ).data;
    return {
      queue: queueOf(queue, taskType),
      samples,
      findings: findingsFor(samples, observation),
      ...(observation === undefined ? {} : { telemetry: observation }),
      ...(denied ? {} : { workers: workersFor(taskType, queue, scenario) }),
    };
  });
  const followUps = rows.flatMap((row) => {
    const latest = row.samples[row.samples.length - 1]!;
    const out: object[] = [];
    for (const section of [
      'statistics',
      'pollers',
      'configuration',
      'routing',
    ] as const)
      if (latest[section].state !== 'unavailable')
        out.push({
          operation: 'task-queue.section',
          input: { queue: row.queue, section },
        });
    if (latest.versions.state === 'reported')
      for (const { target: version } of latest.versions.data)
        if (version.type === 'version')
          out.push({
            operation: 'deployment.describe-version',
            input: {
              namespace,
              deployment: version.deployment,
              buildId: version.buildId,
              reportTaskQueueStats: true,
            },
          });
    if ('workers' in row && row.workers?.state === 'reported')
      for (const entry of row.workers.data.entries)
        out.push({
          operation: 'worker.describe',
          input: { namespace, workerInstanceKey: entry.workerInstanceKey },
        });
    return out;
  });
  return {
    data: {
      queue: reference(queue),
      observedAt:
        Math.max(
          ...rows.map((row) => row.samples[row.samples.length - 1]!.observedAt),
        ) + 220,
      rows,
      followUps: followUps.slice(0, 30),
      summary: rows
        .map((row) => `${row.queue.taskType}: ${row.findings[0]!.summary}`)
        .join(' '),
    },
  };
}

// ---------------------------------------------------------------------------------------------
// Worker fleet

export const digest = 'a'.repeat(64);
export const signature = 'b'.repeat(64);
export type FleetOutcome =
  | 'applies'
  | 'changed'
  | 'expired'
  | 'signature'
  | 'adapter'
  | 'forbidden'
  | 'unavailable';

export const fleetPlan = (
  taskQueue: string,
  taskType: TaskType,
  replicas: number,
  observed = 6,
) => ({
  version: 1 as const,
  connectionId,
  principal: 'local-operator',
  desired: { queue: queueOf(taskQueue, taskType), replicas },
  observed: {
    fleetId: `${taskQueue}-workers`,
    replicas: observed,
    revision: 'rev-2207',
  },
  preparedAt: now,
  expiresAt: now + 5 * 60_000,
  digest,
  signature,
});

export function fleetHandlers(
  outcome: FleetOutcome,
  observed = 6,
): StubHandlers {
  return {
    'worker-fleet.prepare': (input) => {
      const { desired } = input as {
        desired: {
          queue: { taskQueue: string; taskType: TaskType };
          replicas: number;
        };
      };
      if (outcome === 'forbidden')
        return failure(
          'FORBIDDEN',
          'You may not prepare a plan for this queue.',
        );
      if (outcome === 'unavailable')
        return failure('UNAVAILABLE', 'The fleet source did not answer.');
      return {
        data: fleetPlan(
          desired.queue.taskQueue,
          desired.queue.taskType,
          desired.replicas,
          observed,
        ),
      };
    },
    'worker-fleet.apply': () => {
      const refuse = (
        code: 'INVALID_INPUT' | 'CONFLICT' | 'UNKNOWN_OUTCOME',
        message: string,
        outcome: 'not-dispatched' | 'unknown',
      ): StubAnswer => ({
        error: { code, message, retry: 'do-not-retry', outcome },
      });
      if (outcome === 'signature')
        return refuse(
          'INVALID_INPUT',
          'The worker fleet plan is invalid or has been modified.',
          'not-dispatched',
        );
      if (outcome === 'expired')
        return refuse(
          'CONFLICT',
          'The worker fleet plan has expired or has an invalid time window.',
          'not-dispatched',
        );
      if (outcome === 'changed')
        return refuse(
          'CONFLICT',
          'The worker fleet changed before apply.',
          'not-dispatched',
        );
      if (outcome === 'adapter')
        return refuse(
          'UNKNOWN_OUTCOME',
          'The fleet host failed after the plan was sent.',
          'unknown',
        );
      return { data: { outcome: 'completed', observation: {} } };
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The whole page

export type PageOptions = {
  queues?: StubQueue[];
  workers?: StubWorker[];
  telemetry?: Installed;
  fleet?: Installed;
  telemetryHost?: TelemetryHost;
  scenario?: Scenario;
  fleetOutcome?: FleetOutcome;
  /** The count the fleet host reports when a plan is prepared. */
  fleetObserved?: number;
};

/** Every read a task queue page makes, answering for the queues and workers given. */
export function queueHandlers(options: PageOptions = {}): StubHandlers {
  const known = options.queues ?? queues;
  const find = (input: unknown) => {
    const { queue } = input as {
      queue: { taskQueue: string; taskType: TaskType };
    };
    return (
      known.find(
        (entry) =>
          entry.name === queue.taskQueue && entry.taskType === queue.taskType,
      ) ??
      ({
        name: queue.taskQueue,
        taskType: queue.taskType,
        statistics: { backlog: '0', added: 0.2, dispatched: 0.2 },
        pollers: [{ identity: 'lab@host-3', ago: 2 }],
        routing: { kind: 'unversioned' },
        partitions: 4,
      } satisfies StubQueue)
    );
  };
  return {
    'connection.capabilities': capabilityHandler({
      telemetry: options.telemetry ?? 'installed',
      fleet: options.fleet ?? 'installed',
    }),
    'task-queue.section': (input) => ({
      data: sectionAnswer(find(input), (input as { section: string }).section),
    }),
    'task-queue.partitions': (input) => ({
      data: partitionsAnswer(find(input)),
    }),
    'task-queue.diagnose': (input) =>
      diagnosisAnswer(
        options.scenario ?? 'saturated',
        options.telemetry === 'not-installed'
          ? 'none'
          : (options.telemetryHost ?? 'reports'),
        input as never,
      ),
    'task-queue.telemetry': (input) =>
      telemetryAnswer(options.telemetryHost ?? 'reports', input as never),
    ...workerHandlers(options.workers ?? registry),
    ...fleetHandlers(options.fleetOutcome ?? 'applies', options.fleetObserved),
  };
}

/** The handlers for the Task queues list: the registry names the queues, each read for its two task types. */
export function listHandlers(
  workers: StubWorker[] = registry,
  list: StubQueue[] = queues,
): StubHandlers {
  const handlers = queueHandlers({ queues: list, workers });
  return { ...handlers };
}

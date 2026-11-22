import assert from 'node:assert/strict';
import { test } from 'node:test';
import proto from '@temporalio/proto';
import {
  taskQueueDiagnosisOperation,
  taskQueueTelemetryOperation,
  type TaskQueueDiagnosisInput,
} from '../src/task-queue-diagnosis.js';
import { workerOperations } from '../src/operations/workers.js';
import { TemporalOperationError } from '../src/protocol.js';
import {
  createOperationExecutor,
  installOperation,
  type OperationExecutor,
} from '../src/server/execute.js';
import {
  installTaskQueueDiagnosis,
  type TaskQueueTelemetry,
} from '../src/server/task-queue-diagnosis.js';
import type { RequestContext } from '../src/server/authorization.js';
import type { TaskQueueSection } from '../src/task-queue.js';

const scope = { connectionId: 'test', authorizationKey: 'authorized' };
const queue = {
  kind: 'task-queue' as const,
  connectionId: 'test',
  namespace: 'default',
  taskQueue: 'orders',
};
const request: RequestContext = {
  scope,
  principal: 'operator',
  authorize: () => 'allowed',
};
const { WORKER_VERSIONING_MODE_VERSIONED } =
  proto.temporal.api.enums.v1.WorkerVersioningMode;
const stableBuild = {
  type: 'version' as const,
  deployment: 'orders',
  buildId: 'stable',
};
const routing = {
  section: 'routing' as const,
  current: stableBuild,
  ramp: { type: 'inactive' as const },
};
const poller = {
  identity: 'worker-1',
  ratePerSecond: 0,
  observation: {
    deploymentOptions: {
      deploymentName: 'orders',
      buildId: 'candidate',
      workerVersioningMode: WORKER_VERSIONING_MODE_VERSIONED,
    },
  },
};
const stats = (backlog: string): TaskQueueSection<'statistics'> => ({
  section: 'statistics',
  state: 'reported',
  statistics: {
    approximateBacklogCount: backlog,
    tasksAddRate: 3,
    tasksDispatchRate: 1,
    rateLimitingActive: false,
    observation: {},
  },
  byPriority: {},
});
const sections = {
  pollers: { section: 'pollers', pollers: [] },
  routing,
  statistics: stats('1'),
  configuration: { section: 'configuration', state: 'unreported' },
} satisfies {
  [Section in TaskQueueSection['section']]: TaskQueueSection<Section>;
};

function setup(
  observe: (
    input: Parameters<typeof workerOperations.queueSection.reference>[0],
  ) => TaskQueueSection,
  telemetry?: TaskQueueTelemetry,
) {
  let executor: OperationExecutor;
  executor = createOperationExecutor([
    installOperation(workerOperations.queueSection, async (input) =>
      observe(input),
    ),
    ...installTaskQueueDiagnosis(
      (...args) => executor.execute(...args),
      telemetry,
    ),
  ]);
  return executor;
}
async function diagnose(
  executor: OperationExecutor,
  input: Omit<TaskQueueDiagnosisInput, 'queue'> = {},
  context = request,
) {
  const result = await executor.execute(
    taskQueueDiagnosisOperation.descriptor.id,
    { queue, ...input },
    scope,
    context,
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  return taskQueueDiagnosisOperation.output.parse(result.data);
}

test('separates queue types, identifies an empty routed build, and never calls one sample a trend', async () => {
  const executor = setup(({ queue, section }) =>
    section === 'pollers' && queue.taskType === 'activity'
      ? { section, pollers: [poller] }
      : sections[section],
  );
  const report = await diagnose(executor);
  assert.deepEqual(
    report.rows.map(({ queue }) => queue.taskType),
    ['workflow', 'activity'],
  );
  const [workflow, activity] = report.rows;
  assert.deepEqual(
    workflow!.findings.map(({ code }) => code),
    ['no-recent-pollers', 'routed-build-no-pollers'],
  );
  assert.deepEqual(
    activity!.findings.map(({ code }) => code),
    ['routed-build-no-pollers'],
  );
  assert.deepEqual(activity!.samples[0]!.versions, {
    state: 'reported',
    data: [{ target: stableBuild, count: 0, unknownPollers: 0 }],
  });
  assert.ok(
    report.followUps.some(
      ({ operation }) => operation === 'deployment.describe-version',
    ),
  );
});

test('two samples support a backlog trend and zero is a valid configured limit', async () => {
  let count = 0;
  const executor = setup(({ section }) => {
    if (section === 'statistics') return stats(String(++count));
    if (section === 'configuration')
      return {
        section,
        state: 'reported',
        configuration: {
          queueRateLimit: { mode: 'limited', requestsPerSecond: 0 },
          fairnessKeysRateLimitDefault: { mode: 'default' },
          fairnessWeightOverrides: {},
        },
      };
    return sections[section];
  });
  const [row] = (
    await diagnose(executor, { taskType: 'workflow', sampleIntervalMs: 100 })
  ).rows;
  assert.equal(row!.samples.length, 2);
  assert.ok(row!.samples[1]!.observedAt - row!.samples[0]!.observedAt >= 100);
  assert.deepEqual(
    row!.findings.find(({ code }) => code === 'backlog-growing')?.evidence,
    [
      { sample: 0, section: 'statistics' },
      { sample: 1, section: 'statistics' },
    ],
  );
  assert.match(
    row!.findings.find(({ code }) => code === 'rate-limit-configured')!.summary,
    /0 tasks per second/,
  );
  assert.ok(!row!.findings.some(({ code }) => code === 'rate-limit-active'));
});

test('older queued work does not imply more queued work', async () => {
  let sample = 0;
  const executor = setup(({ section }) => {
    if (section !== 'statistics') return sections[section];
    sample += 1;
    const report = stats(String(5 - sample));
    if (report.state === 'reported')
      report.statistics.approximateBacklogAge = {
        seconds: String(sample),
        nanos: 0,
      };
    return report;
  });
  const [row] = (
    await diagnose(executor, { taskType: 'activity', sampleIntervalMs: 100 })
  ).rows;
  assert.ok(row!.findings.some(({ code }) => code === 'backlog-aging'));
  assert.ok(!row!.findings.some(({ code }) => code === 'backlog-growing'));
});

test('unknown version information and forbidden sections cannot establish missing pollers', async () => {
  const executor = setup(({ section }) =>
    section === 'pollers'
      ? { section, pollers: [{ ...poller, observation: {} }] }
      : sections[section],
  );
  const report = await diagnose(
    executor,
    { taskType: 'workflow' },
    {
      ...request,
      authorize: ({ operation, input }) =>
        operation.id === 'task-queue.section' &&
        (input as { section: string }).section === 'statistics'
          ? 'forbidden'
          : 'allowed',
    },
  );
  const row = report.rows[0]!;
  assert.deepEqual(row.samples[0]!.statistics, {
    state: 'unavailable',
    code: 'FORBIDDEN',
  });
  assert.deepEqual(
    row.findings.map(({ code }) => code),
    ['insufficient-evidence'],
  );
  assert.ok(
    !report.followUps.some(
      ({ operation, input }) =>
        operation === 'task-queue.section' && input.section === 'statistics',
    ),
  );
});

test('the system default stays evidence without implying a configured or active limit', async () => {
  const executor = setup(({ section }) => {
    if (section === 'pollers')
      return {
        section,
        pollers: [
          {
            ...poller,
            observation: {
              workerVersionCapabilities: { useVersioning: false },
            },
          },
        ],
      };
    if (section === 'routing')
      return { ...routing, current: { type: 'unversioned' } };
    if (section === 'configuration')
      return {
        section,
        state: 'unreported',
        effectiveRateLimit: {
          requestsPerSecond: 1000,
          source: 'system',
          sourceCode: 3,
        },
      };
    return sections[section];
  });
  const [row] = (await diagnose(executor, { taskType: 'activity' })).rows;
  assert.deepEqual(
    row!.findings.map(({ code }) => code),
    ['insufficient-evidence'],
  );
  assert.deepEqual(row!.samples[0]!.configuration, {
    state: 'reported',
    data: { effectiveRequestsPerSecond: 1000, source: 'system' },
  });
});

test('authorization for one row does not allow collection or links for another', async () => {
  const observedTypes: string[] = [];
  const executor = setup(({ queue, section }) => {
    observedTypes.push(queue.taskType);
    return sections[section];
  });
  const report = await diagnose(
    executor,
    {},
    {
      ...request,
      authorize: ({ operation, resource }) =>
        operation.id === 'task-queue.diagnose' &&
        resource.kind === 'task-queue' &&
        resource.taskType === 'activity'
          ? 'forbidden'
          : 'allowed',
    },
  );
  assert.deepEqual(new Set(observedTypes), new Set(['workflow']));
  assert.deepEqual(report.rows[1]!.samples[0]!.pollers, {
    state: 'unavailable',
    code: 'FORBIDDEN',
  });
  assert.ok(
    !report.followUps.some(
      ({ operation, input }) =>
        operation === 'task-queue.section' &&
        input.queue.taskType === 'activity',
    ),
  );
});

test('optional scoped telemetry contributes evidence without treating zero slots as unknown', async () => {
  const executor = setup(
    ({ section }) => sections[section],
    ({ queue, to }) => {
      assert.equal(queue.taskType, 'activity');
      return Promise.resolve({
        source: 'fixture',
        observedAt: to,
        availableSlots: 0,
        usedSlots: 5,
        cpuUtilization: 0.8,
        downstreamLatencyP95Ms: 99,
        limits: { cpuUtilization: 0.75, downstreamLatencyP95Ms: 50 },
      });
    },
  );
  const [row] = (await diagnose(executor, { taskType: 'activity' })).rows;
  assert.deepEqual(
    row!.findings.slice(-3).map(({ code }) => code),
    [
      'slots-exhausted',
      'resource-limit-reached',
      'downstream-latency-limit-exceeded',
    ],
  );
  const forbidden = await diagnose(
    executor,
    { taskType: 'activity' },
    {
      ...request,
      authorize: ({ operation }) =>
        operation.id === taskQueueTelemetryOperation.descriptor.id
          ? 'forbidden'
          : 'allowed',
    },
  );
  assert.deepEqual(forbidden.rows[0]?.telemetry, {
    state: 'unavailable',
    code: 'FORBIDDEN',
  });
  assert.ok(
    !forbidden.rows[0]?.findings.some(({ code }) => code === 'slots-exhausted'),
  );
});

test('an aborted trend stops before it starts the second round of reads', async () => {
  const abort = new AbortController();
  let statsReads = 0;
  const executor = setup(({ section }) => {
    if (section === 'statistics') statsReads += 1;
    if (section === 'routing') abort.abort();
    return sections[section];
  });
  const result = await executor.execute(
    taskQueueDiagnosisOperation.descriptor.id,
    { queue, taskType: 'workflow', sampleIntervalMs: 100 },
    scope,
    request,
    { signal: abort.signal },
  );
  if (result.ok) throw new Error('Expected an aborted operation');
  assert.equal(
    result.error.code,
    'CANCELED',
    new TemporalOperationError(result.error).message,
  );
  assert.equal(statsReads, 1);
});

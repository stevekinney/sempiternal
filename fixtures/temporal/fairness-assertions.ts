import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import {
  activityOperations,
  wireRecordSchema,
  workerOperations,
} from 'temporal-integration';
import type {
  OperationTransport,
  TaskQueueReference,
} from 'temporal-integration';
import { until } from './environment.ts';

export async function verifyTaskQueueFairness(options: {
  environment: TestWorkflowEnvironment;
  transport: OperationTransport;
  namespace: string;
  prefix: string;
  enabled: boolean;
}) {
  const { environment, transport, namespace, prefix, enabled } = options;
  const taskQueue = `${prefix}-fairness`;
  const queue: TaskQueueReference = {
    kind: 'task-queue',
    connectionId: 'fixture',
    namespace,
    taskQueue,
    taskType: 'activity',
  };
  const operations = workerOperations;
  const pollers = await transport.execute(operations.queueSection, {
    queue,
    section: 'pollers',
  });
  assert.deepEqual(pollers.pollers, []);
  const partitions = await transport.execute(operations.partitions, { queue });
  assert.ok(Array.isArray(partitions.activityTaskQueuePartitions));
  assert.equal(partitions.activityTaskQueuePartitions.length, 1);

  const reason = 'fixture queue configuration';
  const limit = { mode: 'set' as const, requestsPerSecond: 100, reason };
  await transport.execute(operations.changeQueueConfiguration, {
    queue,
    queueRateLimit: limit,
    defaultFairnessRateLimit: limit,
    fairnessWeights: { heavy: 4, temporary: 2 },
  });
  const readConfiguration = async (signal: AbortSignal) =>
    wireRecordSchema.parse(
      (
        await transport.execute(
          operations.queueSection,
          { queue, section: 'configuration' },
          { signal },
        )
      ).configuration ?? {},
    );
  const configured = await until(
    'queue weight and rate changes',
    readConfiguration,
    (configuration) =>
      configuration.queueRateLimit !== undefined &&
      configuration.fairnessKeysRateLimitDefault !== undefined &&
      configuration.fairnessWeightOverrides !== undefined,
  );
  for (const rate of [
    configured.queueRateLimit,
    configured.fairnessKeysRateLimitDefault,
  ]) {
    assert.equal(
      wireRecordSchema.parse(wireRecordSchema.parse(rate).rateLimit)
        .requestsPerSecond,
      limit.requestsPerSecond,
    );
  }
  assert.deepEqual(configured.fairnessWeightOverrides, {
    heavy: 4,
    temporary: 2,
  });
  await transport.execute(operations.changeQueueConfiguration, {
    queue,
    queueRateLimit: { mode: 'reset', reason },
    defaultFairnessRateLimit: { mode: 'reset', reason },
    removeFairnessWeights: ['temporary'],
  });
  const reset = await until(
    'queue rate reset and weight removal',
    readConfiguration,
    (configuration) => {
      const overrides = wireRecordSchema.parse(
        configuration.fairnessWeightOverrides ?? {},
      );
      return (
        !overrides.temporary &&
        !wireRecordSchema.parse(configuration.queueRateLimit ?? {}).rateLimit &&
        !wireRecordSchema.parse(
          configuration.fairnessKeysRateLimitDefault ?? {},
        ).rateLimit
      );
    },
  );
  assert.deepEqual(reset.fairnessWeightOverrides, { heavy: 4 });

  const runs: { activityId: string; runId: string; fairnessKey: string }[] = [];
  for (let index = 0; index < 48; index++) {
    const fairnessKey = index % 2 === 0 ? 'light' : 'heavy';
    const activityId = `${taskQueue}-${index}`;
    const { runId } = await transport.execute(activityOperations.start, {
      namespace,
      taskQueue,
      activityId,
      activityType: 'recordDispatch',
      requestId: randomUUID(),
      arguments: { encoding: 'application', values: [fairnessKey] },
      scheduleToCloseTimeout: { seconds: '60', nanos: 0 },
      startToCloseTimeout: { seconds: '10', nanos: 0 },
      priority: { priorityKey: 3, fairnessKey, fairnessWeight: 1 },
    });
    runs.push({ activityId, runId, fairnessKey });
  }
  const backlog = await until(
    'both keys in the offline Activity backlog',
    (signal) =>
      transport.execute(
        operations.queueSection,
        { queue, section: 'statistics' },
        { signal },
      ),
    ({ statistics }) =>
      Number(
        wireRecordSchema.parse(statistics ?? {}).approximateBacklogCount ?? 0,
      ) >= runs.length,
  );
  assert.ok(backlog.statistics);
  const priorityBreakdown = wireRecordSchema.parse(backlog.byPriority);
  assert.ok(priorityBreakdown['3']);
  assert.equal(priorityBreakdown['1'], undefined);

  const dispatched: string[] = [];
  const worker = await Worker.create({
    connection: environment.nativeConnection,
    namespace,
    taskQueue,
    maxConcurrentActivityTaskExecutions: 1,
    activityTaskPollerBehavior: { type: 'simple-maximum', maximum: 1 },
    activities: {
      async recordDispatch(fairnessKey: string) {
        dispatched.push(fairnessKey);
        return fairnessKey;
      },
    },
  });
  await worker.runUntil(() =>
    environment.connection.withDeadline(Date.now() + 20_000, async () => {
      await Promise.all(
        runs.map(async ({ activityId, runId, fairnessKey }) => {
          const result = await environment.client.activity
            .getHandle(activityId, runId)
            .result();
          assert.equal(result, fairnessKey);
        }),
      );
    }),
  );
  const sample = dispatched.slice(0, 20);
  const heavy = sample.filter((entry) => entry === 'heavy').length;
  const light = sample.filter((entry) => entry === 'light').length;
  assert.equal(dispatched.length, 48);
  assert.equal(heavy + light, 20);
  if (enabled) {
    assert.ok(
      heavy >= 13 && light >= 1,
      `weighted dispatch sample: ${heavy} heavy and ${light} light`,
    );
  } else {
    assert.ok(
      heavy >= 7 && heavy <= 13,
      `unweighted dispatch sample: ${heavy} heavy and ${light} light`,
    );
  }
  return {
    enabled,
    completed: dispatched.length,
    firstTwenty: { heavy, light },
  };
}

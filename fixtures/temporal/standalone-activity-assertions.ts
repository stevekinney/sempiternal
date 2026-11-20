import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { activityInfo, heartbeat } from '@temporalio/activity';
import { ApplicationFailure } from '@temporalio/common';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import {
  activityOperations as activities,
  batchOperations,
  wireRecordSchema,
} from 'temporal-gateway';
import type { OperationInput, OperationTransport } from 'temporal-gateway';
import { operationErrorMatches, until } from './environment.ts';

const duration = (seconds: number) => ({ seconds: String(seconds), nanos: 0 });

export async function verifyStandaloneActivities(options: {
  environment: TestWorkflowEnvironment;
  namespace: string;
  prefix: string;
  connectionId: string;
  transport: OperationTransport;
}) {
  const { environment, namespace, prefix, connectionId, transport } = options;
  const taskQueue = `${prefix}-standalone-offline`;
  const input = (suffix: string): OperationInput<typeof activities.start> => ({
    namespace,
    taskQueue,
    activityId: `${prefix}-standalone-${suffix}`,
    requestId: randomUUID(),
    activityType: 'retryAndHeartbeat',
    arguments: { encoding: 'application', values: [] },
    startToCloseTimeout: duration(20),
    scheduleToCloseTimeout: duration(45),
    heartbeatTimeout: duration(15),
    retryPolicy: { maximumAttempts: 2, initialInterval: duration(1) },
    conflictPolicy: 'fail',
  });
  const start = async (startInput: OperationInput<typeof activities.start>) => {
    const { runId, disposition } = await transport.execute(
      activities.start,
      startInput,
    );
    assert.equal(disposition, 'started');
    return { namespace, activityId: startInput.activityId, runId };
  };
  const read = async (
    target: OperationInput<typeof activities.describe>,
    signal: AbortSignal,
  ) => (await transport.execute(activities.describe, target, { signal })).info;
  const reason = 'fixture operator command';
  const requestId = () => ({ requestId: randomUUID() });

  const startInput = { ...input('retry'), startDelay: duration(2) };
  const execution = await start(startInput);
  const delayed = await transport.execute(activities.describe, execution);
  assert.equal(
    wireRecordSchema.parse(wireRecordSchema.parse(delayed.info).startDelay)
      .seconds,
    '2',
  );
  await assert.rejects(
    transport.execute(activities.start, { ...startInput, ...requestId() }),
    operationErrorMatches('CONFLICT'),
  );
  const duplicate = await transport.execute(activities.start, {
    ...startInput,
    ...requestId(),
    conflictPolicy: 'use-existing',
  });
  assert.equal(duplicate.runId, execution.runId);
  assert.equal(duplicate.disposition, 'reused');

  await transport.execute(activities.pause, {
    ...execution,
    ...requestId(),
    reason,
  });
  await until(
    'paused standalone Activity',
    (signal) => read(execution, signal),
    (info) => info?.status === 7,
  );
  const updated = await transport.execute(activities.updateOptions, {
    ...execution,
    ...requestId(),
    change: { kind: 'set', options: { startToCloseTimeout: duration(18) } },
  });
  const updatedOptions = wireRecordSchema.parse(
    updated.observation.activityOptions,
  );
  assert.equal(
    wireRecordSchema.parse(updatedOptions.startToCloseTimeout).seconds,
    '18',
  );
  assert.equal(
    wireRecordSchema.parse(updatedOptions.heartbeatTimeout).seconds,
    '15',
  );
  await transport.execute(activities.reset, {
    ...execution,
    ...requestId(),
    resetHeartbeat: true,
    keepPaused: true,
  });
  await until(
    'still paused after standalone reset',
    (signal) => read(execution, signal),
    (info) => info?.status === 7,
  );
  const restored = await transport.execute(activities.updateOptions, {
    ...execution,
    ...requestId(),
    change: { kind: 'restore-original' },
  });
  assert.equal(
    wireRecordSchema.parse(
      wireRecordSchema.parse(restored.observation.activityOptions)
        .startToCloseTimeout,
    ).seconds,
    '20',
  );
  await transport.execute(activities.resume, {
    ...execution,
    ...requestId(),
    reason,
  });
  await until(
    'resumed standalone Activity',
    (signal) => read(execution, signal),
    (info) => info?.status === 1,
  );

  const canceled = await start(input('canceled'));
  await transport.execute(activities.requestCancellation, {
    ...canceled,
    ...requestId(),
    reason,
  });
  await until(
    'canceled standalone Activity',
    (signal) => read(canceled, signal),
    (info) => info?.status === 4,
  );
  const terminated = await start(input('terminated'));
  await transport.execute(activities.terminate, {
    ...terminated,
    ...requestId(),
    reason,
  });
  await until(
    'terminated standalone Activity',
    (signal) => read(terminated, signal),
    (info) => info?.status === 5,
  );
  const batchTargets = await Promise.all([
    start(input('batch-first')),
    start(input('batch-second')),
  ]);
  const batchJobId = `${prefix}-activity-batch`;
  const batch = await transport.execute(batchOperations.start, {
    namespace,
    jobId: batchJobId,
    reason,
    action: 'terminate',
    maxOperationsPerSecond: 10,
    target: {
      type: 'exact-activities',
      executions: [...batchTargets, terminated].map((target) => ({
        kind: 'activity-execution' as const,
        connectionId,
        ...target,
      })),
    },
  });
  assert.equal(batch.outcome, 'accepted');
  const batchStatus = await until(
    'standalone Activity batch completion',
    (signal) =>
      transport.execute(
        batchOperations.describe,
        { namespace, jobId: batchJobId },
        { signal },
      ),
    (result) => result.state === 2 || result.state === 3,
  );
  assert.equal(batchStatus.state, 2);
  assert.equal(batchStatus.totalOperationCount, '3');
  assert.equal(batchStatus.completeOperationCount, '2');
  assert.equal(batchStatus.failureOperationCount, '1');
  await Promise.all(
    batchTargets.map((target) =>
      until(
        'terminated standalone Activity batch target',
        (signal) => read(target, signal),
        (info) => info?.status === 5,
      ),
    ),
  );
  const failed = await start({
    ...input('failure'),
    activityType: 'terminalFailure',
  });

  const release = Promise.withResolvers<void>();
  const worker = await Worker.create({
    connection: environment.nativeConnection,
    namespace,
    taskQueue,
    activities: {
      async retryAndHeartbeat() {
        if (activityInfo().attempt === 1)
          throw ApplicationFailure.retryable(
            'retry first attempt',
            'FixtureStandaloneRetry',
          );
        heartbeat('standalone-heartbeat');
        await release.promise;
        return 'standalone-success';
      },
      async terminalFailure() {
        throw ApplicationFailure.nonRetryable(
          'terminal failure',
          'FixtureStandaloneFailure',
        );
      },
    },
  });

  const inspected = await worker.runUntil(async () => {
    try {
      const live = await until(
        'standalone retry with heartbeat',
        (signal) =>
          transport.execute(activities.describe, execution, { signal }),
        ({ info, lastFailure, heartbeatDetails }) =>
          info.attempt === 2 && !!lastFailure && !!heartbeatDetails?.length,
      );
      assert.ok(live.lastFailure?.info.type === 'application');
      assert.equal(
        live.lastFailure.info.attributes.type,
        'FixtureStandaloneRetry',
      );
      const lean = await transport.execute(activities.describe, {
        ...execution,
        includeHeartbeatDetails: false,
        includeLastFailure: false,
      });
      assert.equal(lean.heartbeatDetails, undefined);
      assert.equal(lean.lastFailure, undefined);
      release.resolve();
      assert.equal(
        await environment.client.activity
          .getHandle(execution.activityId, execution.runId)
          .result(),
        'standalone-success',
      );
      const succeeded = await transport.execute(activities.result, execution);
      assert.ok(succeeded.state === 'completed');
      assert.equal(succeeded.outcome.type, 'success');
      await assert.rejects(
        environment.client.activity
          .getHandle(failed.activityId, failed.runId)
          .result(),
      );
      const failure = await transport.execute(activities.result, failed);
      assert.ok(failure.state === 'completed');
      assert.equal(failure.outcome.type, 'failure');
      return { attempt: live.info.attempt };
    } finally {
      release.resolve();
    }
  });
  const query = `ActivityId = "${execution.activityId}"`;
  const page = await until(
    'standalone Activity visibility',
    (signal) =>
      transport.execute(
        activities.list,
        { namespace, query, pageSize: 10 },
        { signal },
      ),
    (page) => page.entries.some((entry) => entry.runId === execution.runId),
  );
  assert.equal(page.entries[0]?.activityId, execution.activityId);
  const counted = await transport.execute(activities.count, {
    namespace,
    query,
  });
  assert.equal(counted.count, '1');
  await transport.execute(activities.delete, terminated);
  await until(
    'deleted standalone Activity',
    async (signal) => {
      try {
        await transport.execute(activities.describe, terminated, { signal });
        return false;
      } catch (error) {
        if (operationErrorMatches('NOT_FOUND')(error)) return true;
        throw error;
      }
    },
    Boolean,
  );
  return {
    execution,
    canceled,
    terminated,
    failed,
    inspected,
    batchJobId,
    batchStatus,
  };
}

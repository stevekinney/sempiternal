import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import proto from '@temporalio/proto';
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

export async function verifyWorkerLifecycle(options: {
  environment: TestWorkflowEnvironment;
  transport: OperationTransport;
  namespace: string;
  prefix: string;
}) {
  const { environment, transport, namespace, prefix } = options;
  const status = proto.temporal.api.enums.v1.WorkerStatus;
  const running = status.WORKER_STATUS_RUNNING;
  const shuttingDown = status.WORKER_STATUS_SHUTTING_DOWN;
  const queueReference = (taskQueue: string): TaskQueueReference => ({
    kind: 'task-queue',
    namespace,
    connectionId: 'fixture',
    taskType: 'activity',
    taskQueue,
  });
  const rows = async (taskQueue: string, signal?: AbortSignal) => {
    const response = await transport.execute(
      workerOperations.list,
      { namespace, pageSize: 100 },
      { signal },
    );
    return response.entries.filter((entry) => entry.taskQueue === taskQueue);
  };
  const workerKey = async (taskQueue: string) => {
    const [entry] = await until(
      'running Worker registry entry',
      (signal) => rows(taskQueue, signal),
      (entries) => entries.some((entry) => entry.status === running),
    );
    assert.ok(typeof entry?.workerInstanceKey === 'string');
    return entry.workerInstanceKey;
  };
  const describe = async (workerInstanceKey: string, signal?: AbortSignal) => {
    const response = await transport.execute(
      workerOperations.describe,
      { namespace, workerInstanceKey },
      { signal },
    );
    return wireRecordSchema.parse(
      wireRecordSchema.parse(response.workerInfo).workerHeartbeat,
    );
  };
  const activity = async (taskQueue: string) => {
    const activityId = `${taskQueue}-echo`;
    const { runId } = await transport.execute(activityOperations.start, {
      namespace,
      taskQueue,
      activityType: 'lifecycleEcho',
      activityId,
      requestId: randomUUID(),
      arguments: { encoding: 'application', values: [] },
      scheduleToCloseTimeout: { seconds: '30', nanos: 0 },
      startToCloseTimeout: { seconds: '20', nanos: 0 },
    });
    return environment.client.activity.getHandle(activityId, runId);
  };
  const gracefulQueue = `${prefix}-graceful`;
  let started = false;
  const release = Promise.withResolvers<void>();
  const graceful = await Worker.create({
    connection: environment.nativeConnection,
    namespace,
    taskQueue: gracefulQueue,
    shutdownGraceTime: '10s',
    activities: {
      async lifecycleEcho() {
        started = true;
        await release.promise;
        return gracefulQueue;
      },
    },
  });
  const gracefulKey = await graceful.runUntil(async () => {
    try {
      const handle = await activity(gracefulQueue);
      const key = await workerKey(gracefulQueue);
      await until(
        'in-flight Activity before shutdown',
        async () => started,
        Boolean,
      );
      const before = await describe(key);
      assert.equal(before.status, running);
      assert.ok(before.heartbeatTime);
      assert.ok(before.activityTaskSlotsInfo);
      graceful.shutdown();
      const stopping = await until(
        'Worker reports graceful shutdown in progress',
        (signal) => describe(key, signal),
        (entry) => entry.status === shuttingDown,
      );
      assert.notDeepEqual(stopping.heartbeatTime, before.heartbeatTime);
      release.resolve();
      assert.equal(
        await environment.connection.withDeadline(Date.now() + 10_000, () =>
          handle.result(),
        ),
        gracefulQueue,
      );
      return key;
    } finally {
      release.resolve();
    }
  });
  assert.equal(graceful.getStatus().runState, 'STOPPED');

  const fixtureDirectory = fileURLToPath(new URL('./', import.meta.url));
  const workerScript = fileURLToPath(
    new URL('./worker-lifecycle-process.ts', import.meta.url),
  );
  async function withChild<T>(
    taskQueue: string,
    heartbeats: 'on' | 'off',
    check: (stop: (signal: NodeJS.Signals) => Promise<void>) => Promise<T>,
  ) {
    const child = spawn(
      process.execPath,
      [
        '--import',
        'tsx',
        workerScript,
        environment.address,
        namespace,
        taskQueue,
        heartbeats,
      ],
      {
        cwd: fixtureDirectory,
        stdio: 'ignore',
      },
    );
    const exited = once(child, 'exit');
    void exited.catch(() => undefined);
    try {
      return await check(async (signal) => {
        assert.equal(child.kill(signal), true);
        assert.deepEqual(
          await exited,
          signal === 'SIGKILL' ? [null, 'SIGKILL'] : [0, null],
        );
      });
    } finally {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGKILL');
      await exited;
    }
  }

  const abruptQueue = `${prefix}-abrupt`;
  const abruptKey = await withChild(abruptQueue, 'on', async (stop) => {
    const key = await workerKey(abruptQueue);
    const handle = await activity(abruptQueue);
    assert.equal(
      await environment.connection.withDeadline(Date.now() + 10_000, () =>
        handle.result(),
      ),
      abruptQueue,
    );
    await stop('SIGKILL');
    const [stale] = await rows(abruptQueue);
    assert.ok(stale);
    assert.equal(stale.workerInstanceKey, key);
    assert.equal(stale.status, running);
    return key;
  });
  await until(
    'expired registry entry after abrupt death',
    (signal) => rows(abruptQueue, signal),
    (entries) => entries.length === 0,
  );

  const noHeartbeatQueue = `${prefix}-no-worker-heartbeat`;
  await withChild(noHeartbeatQueue, 'off', async (stop) => {
    const handle = await activity(noHeartbeatQueue);
    assert.equal(
      await environment.connection.withDeadline(Date.now() + 10_000, () =>
        handle.result(),
      ),
      noHeartbeatQueue,
    );
    const pollers = await transport.execute(workerOperations.queueSection, {
      queue: queueReference(noHeartbeatQueue),
      section: 'pollers',
    });
    assert.ok(Array.isArray(pollers.pollers) && pollers.pollers.length > 0);
    assert.deepEqual(await rows(noHeartbeatQueue), []);
    await stop('SIGTERM');
  });
  return {
    graceful: {
      workerInstanceKey: gracefulKey,
      reportedStatus: shuttingDown,
      finishedInflightActivity: true,
    },
    abrupt: {
      workerInstanceKey: abruptKey,
      lastReportedStatus: running,
      expired: true,
    },
    withoutHeartbeats: { activityPollerObserved: true, registryEntries: 0 },
  };
}

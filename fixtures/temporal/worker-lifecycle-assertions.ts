import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import {
  readTaskQueueSection,
  activityOperations,
  deploymentOperations,
  operationPlanOperations,
  workerOperations,
} from 'sempiternal-web';
import type { OperationTransport, TaskQueueReference } from 'sempiternal-web';
import { operationErrorMatches, until } from './environment.ts';

export async function verifyWorkerLifecycle(options: {
  environment: TestWorkflowEnvironment;
  transport: OperationTransport;
  namespace: string;
  prefix: string;
}) {
  const { environment, transport, namespace, prefix } = options;
  const running = 'running';
  const shuttingDown = 'shutting-down';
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
    return response.heartbeat;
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
  const gracefulKey = await graceful.runUntil(
    async () => {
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
    },
    // The function shuts the Worker down itself, so the Worker can finish shutting down (the
    // released Activity completes) before the client has read the Activity's result. `runUntil`
    // allows no time for that by default and throws `PromiseCompletionTimeoutError`; allow the
    // same 10 s the result is given above.
    { promiseCompletionTimeout: '10s' },
  );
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
    const pollers = await readTaskQueueSection(
      transport,
      queueReference(noHeartbeatQueue),
      'pollers',
    );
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

export async function verifyDeploymentAdministration(
  transport: OperationTransport,
  namespace: string,
  deployment: string,
) {
  const operations = deploymentOperations;
  const target = { namespace, deployment };
  const version = { ...target, buildId: 'registered-without-pollers' };
  const created = await transport.execute(operations.create, {
    ...target,
    requestId: randomUUID(),
  });
  assert.equal(created.outcome, 'accepted');
  const conflictToken = created.conflictToken;
  assert.ok(typeof conflictToken === 'string');
  const manager = await transport.execute(operations.setManager, {
    ...target,
    conflictToken,
    change: { kind: 'self' },
  });
  assert.equal(manager.outcome, 'accepted');
  const observed = (await transport.execute(operations.describe, target))
    .workerDeploymentInfo;
  assert.equal(observed.managerIdentity, 'toolkit-operations');
  const managerToken = manager.conflictToken;
  assert.ok(typeof managerToken === 'string');
  await transport.execute(operations.setManager, {
    ...target,
    conflictToken: managerToken,
    change: { kind: 'clear' },
  });
  const unmanaged = (await transport.execute(operations.describe, target))
    .workerDeploymentInfo;
  assert.equal(unmanaged.managerIdentity ?? '', '');
  assert.equal(
    (
      await transport.execute(operations.createVersion, {
        ...version,
        requestId: randomUUID(),
      })
    ).outcome,
    'accepted',
  );
  const described = (
    await transport.execute(operations.describeVersion, version)
  ).workerDeploymentVersionInfo;
  assert.deepEqual(described.deploymentVersion, {
    deployment,
    buildId: version.buildId,
  });
  const readMetadata = async () =>
    (await transport.execute(operations.describeVersion, version))
      .workerDeploymentVersionInfo.metadata;
  const label = {
    data: Buffer.from('fixture deployment metadata').toString('base64'),
  };
  const updated = await transport.execute(operations.updateVersionMetadata, {
    ...version,
    upsert: { label },
  });
  assert.equal(updated.outcome, 'accepted');
  assert.deepEqual((await readMetadata()).label, label);
  const removed = await transport.execute(operations.updateVersionMetadata, {
    ...version,
    remove: ['label'],
  });
  assert.equal(removed.outcome, 'accepted');
  assert.equal((await readMetadata()).label, undefined);
  const versionDeletion = await transport.execute(
    operationPlanOperations.prepare,
    {
      request: { operation: 'deployment.delete-version', input: version },
    },
  );
  assert.equal(
    (
      await transport.execute(operationPlanOperations.apply, {
        plan: versionDeletion,
        confirm: versionDeletion.digest,
      })
    ).outcome,
    'accepted',
  );
  await assert.rejects(
    transport.execute(operations.describeVersion, version),
    operationErrorMatches('NOT_FOUND'),
  );
  const deploymentDeletion = await transport.execute(
    operationPlanOperations.prepare,
    {
      request: { operation: 'deployment.delete', input: target },
    },
  );
  assert.equal(
    (
      await transport.execute(operationPlanOperations.apply, {
        plan: deploymentDeletion,
        confirm: deploymentDeletion.digest,
      })
    ).outcome,
    'accepted',
  );
  await assert.rejects(
    transport.execute(operations.describe, target),
    operationErrorMatches('NOT_FOUND'),
  );
}

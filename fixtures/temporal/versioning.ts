import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import type { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import {
  bundleWorkflowCode,
  NativeConnection,
  Runtime,
  Worker,
} from '@temporalio/worker';
import {
  deploymentOperations,
  readTaskQueueSection,
  wireRecordSchema,
  workerOperations,
  workflowControlOperations,
  workflowOperations,
} from 'temporal-gateway';
import type { OperationTransport, WorkflowExecution } from 'temporal-gateway';
import { operationErrorMatches, until } from './environment.ts';

async function verifyDeploymentAdministration(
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
  const conflictToken = created.observation.conflictToken;
  assert.ok(typeof conflictToken === 'string');
  const manager = await transport.execute(operations.setManager, {
    ...target,
    conflictToken,
    change: { kind: 'self' },
  });
  assert.equal(manager.outcome, 'accepted');
  const observed = wireRecordSchema.parse(
    (await transport.execute(operations.describe, target)).workerDeploymentInfo,
  );
  assert.equal(observed.managerIdentity, 'toolkit-operations');
  const managerToken = manager.observation.conflictToken;
  assert.ok(typeof managerToken === 'string');
  await transport.execute(operations.setManager, {
    ...target,
    conflictToken: managerToken,
    change: { kind: 'clear' },
  });
  const unmanaged = wireRecordSchema.parse(
    (await transport.execute(operations.describe, target)).workerDeploymentInfo,
  );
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
  const described = wireRecordSchema.parse(
    (await transport.execute(operations.describeVersion, version))
      .workerDeploymentVersionInfo,
  );
  assert.deepEqual(described.deploymentVersion, {
    deploymentName: deployment,
    buildId: version.buildId,
  });
  const readMetadata = async () => {
    const response = await transport.execute(
      operations.describeVersion,
      version,
    );
    const info = wireRecordSchema.parse(response.workerDeploymentVersionInfo);
    const metadata = wireRecordSchema.parse(info.metadata ?? {});
    return wireRecordSchema.parse(metadata.entries ?? {});
  };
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
  assert.equal(
    (await transport.execute(operations.deleteVersion, version)).outcome,
    'accepted',
  );
  await assert.rejects(
    transport.execute(operations.describeVersion, version),
    operationErrorMatches('NOT_FOUND'),
  );
  assert.equal(
    (await transport.execute(operations.delete, target)).outcome,
    'accepted',
  );
  await assert.rejects(
    transport.execute(operations.describe, target),
    operationErrorMatches('NOT_FOUND'),
  );
}

export async function verifyWorkerDeployments(options: {
  address: string;
  client: Client;
  transport: OperationTransport;
  workflowBundle: WorkflowBundleWithSourceMap;
  namespace: string;
  prefix: string;
}) {
  const { client, address, transport, workflowBundle, namespace, prefix } =
    options;
  await verifyDeploymentAdministration(
    transport,
    namespace,
    `${prefix}-deployment-admin`,
  );
  const taskQueue = `${prefix}-versioned`;
  const deployment = `${prefix}-deployment`;
  const identity = `${prefix}-shared-display`;
  const upgradedBundle = await bundleWorkflowCode({
    workflowsPath: fileURLToPath(
      new URL('./versioning-upgraded-workflows.ts', import.meta.url),
    ),
    logger: Runtime.instance().logger,
  });
  const make = (
    connection: NativeConnection,
    buildId: string,
    behavior: 'PINNED' | 'AUTO_UPGRADE',
  ) =>
    Worker.create({
      connection,
      namespace,
      taskQueue,
      workflowBundle: buildId === 'one' ? workflowBundle : upgradedBundle,
      identity,
      activities: { echoActivity: async (value: string) => value },
      workerDeploymentOptions: {
        version: { deploymentName: deployment, buildId },
        useWorkerVersioning: true,
        defaultVersioningBehavior: behavior,
      },
    });
  const primary = await NativeConnection.connect({ address });
  try {
    const secondary = await NativeConnection.connect({ address });
    try {
      const first = await make(primary, 'one', 'PINNED');
      return await first.runUntil(async () => {
        const second = await make(secondary, 'two', 'AUTO_UPGRADE');
        return second.runUntil(async () => {
          const service = client.workflowService;
          const trackedBuilds = new Set(['one', 'two']);
          await until(
            'deployment versions to register',
            (signal) =>
              transport.execute(
                deploymentOperations.list,
                { namespace, pageSize: 100 },
                { signal },
              ),
            (result) =>
              result.entries.some((entry) => entry.name === deployment),
          );
          await until(
            'both deployment builds',
            (signal) =>
              transport.execute(
                deploymentOperations.describe,
                { namespace, deployment },
                { signal },
              ),
            (result) => {
              const summary = result.workerDeploymentInfo;
              if (
                !summary ||
                typeof summary !== 'object' ||
                Array.isArray(summary) ||
                !Array.isArray(summary.versionSummaries)
              )
                return false;
              const builds = summary.versionSummaries.flatMap((entry) =>
                entry &&
                typeof entry === 'object' &&
                !Array.isArray(entry) &&
                entry.deploymentVersion &&
                typeof entry.deploymentVersion === 'object' &&
                !Array.isArray(entry.deploymentVersion) &&
                typeof entry.deploymentVersion.buildId === 'string'
                  ? [entry.deploymentVersion.buildId]
                  : [],
              );
              return [...trackedBuilds].every((build) =>
                builds.includes(build),
              );
            },
          );
          const inventory = await until(
            'two Worker instances with the same display identity',
            (signal) =>
              transport.execute(
                workerOperations.list,
                { namespace, pageSize: 100 },
                { signal },
              ),
            (result) =>
              result.entries.filter((entry) => entry.taskQueue === taskQueue)
                .length === 2,
          );
          const workers = inventory.entries.filter(
            (entry) => entry.taskQueue === taskQueue,
          );
          const reportedIdentities = workers.map(
            (entry) => entry.workerIdentity,
          );
          assert.ok(
            reportedIdentities.every(
              (entry) => typeof entry === 'string' && entry.length > 0,
            ),
          );
          assert.equal(new Set(reportedIdentities).size, 1);
          const instanceKeys = workers.map((entry) => entry.workerInstanceKey);
          assert.ok(instanceKeys.every((key) => typeof key === 'string'));
          assert.equal(new Set(instanceKeys).size, 2);
          const workerCount = await until(
            'count of Workers on the versioned task queue',
            (signal) =>
              transport.execute(
                workerOperations.count,
                { namespace, query: `TaskQueue = "${taskQueue}"` },
                { signal },
              ),
            ({ count }) => count === '2',
          );
          const [worker] = workers;
          assert.ok(worker && typeof worker.workerInstanceKey === 'string');
          await assert.rejects(
            transport.execute(workerOperations.updateConfiguration, {
              namespace,
              workerInstanceKey: worker.workerInstanceKey,
              workerGroupingKey:
                typeof worker.workerGroupingKey === 'string'
                  ? worker.workerGroupingKey
                  : `${prefix}-worker-configuration`,
              reason: 'fixture capability probe',
              workflowCacheSize: 100,
            }),
            operationErrorMatches('UNSUPPORTED', 'rejected'),
          );

          const token = async () => {
            const result = await transport.execute(
              deploymentOperations.describe,
              { namespace, deployment },
            );
            return result.conflictToken;
          };
          await transport.execute(deploymentOperations.setCurrent, {
            namespace,
            deployment,
            target: { type: 'version', buildId: 'one' },
            conflictToken: await token(),
          });
          await assert.rejects(
            transport.execute(deploymentOperations.setCurrent, {
              namespace,
              deployment,
              target: {
                type: 'version',
                buildId: 'without-a-registered-worker',
              },
              conflictToken: await token(),
            }),
            operationErrorMatches('NOT_FOUND', 'rejected'),
          );
          const start = (suffix: string) =>
            client.workflow.start('probeWorkflow', {
              taskQueue,
              workflowId: `${prefix}-version-${suffix}`,
              workflowExecutionTimeout: '30s',
              args: [suffix],
            });
          const describeBuild = (
            workflowId: string,
            runId: string,
            signal: AbortSignal,
          ) =>
            client.connection.withAbortSignal(signal, () =>
              service.describeWorkflowExecution({
                namespace,
                execution: { workflowId, runId },
              }),
            );
          const pinned = await start('pinned');
          const pinnedDescription = await until(
            'a pinned Workflow task on the current build',
            (signal) =>
              describeBuild(
                pinned.workflowId,
                pinned.firstExecutionRunId,
                signal,
              ),
            ({ workflowExecutionInfo }) =>
              workflowExecutionInfo?.versioningInfo?.deploymentVersion
                ?.buildId === 'one',
          );
          assert.equal(
            pinnedDescription.workflowExecutionInfo?.versioningInfo?.behavior,
            1,
          );
          const migrating = await start('migrating');
          await until(
            'the migrating Workflow first completes a task on the old build',
            (signal) =>
              describeBuild(
                migrating.workflowId,
                migrating.firstExecutionRunId,
                signal,
              ),
            (result) =>
              result.workflowExecutionInfo?.versioningInfo?.deploymentVersion
                ?.buildId === 'one',
          );
          await transport.execute(deploymentOperations.setRamping, {
            namespace,
            deployment,
            target: { type: 'version', buildId: 'two' },
            conflictToken: await token(),
            percentage: 100,
          });
          const routing = await until(
            'versioned task queue ramp',
            (signal) =>
              readTaskQueueSection(
                transport,
                {
                  kind: 'task-queue',
                  connectionId: 'fixture',
                  namespace,
                  taskQueue,
                  taskType: 'workflow',
                },
                'routing',
                { signal },
              ),
            (section) =>
              section.ramp.type === 'active' && section.ramp.percentage === 100,
          );
          assert.deepEqual(routing.current, {
            type: 'version',
            deployment,
            buildId: 'one',
          });
          assert.deepEqual(routing.ramp, {
            type: 'active',
            target: { type: 'version', deployment, buildId: 'two' },
            percentage: 100,
          });
          const upgrading = await start('upgrading');
          const upgradedDescription = await until(
            'an auto-upgrade Workflow task on the ramping build',
            (signal) =>
              describeBuild(
                upgrading.workflowId,
                upgrading.firstExecutionRunId,
                signal,
              ),
            ({ workflowExecutionInfo }) =>
              workflowExecutionInfo?.versioningInfo?.deploymentVersion
                ?.buildId === 'two',
          );
          assert.equal(
            upgradedDescription.workflowExecutionInfo?.versioningInfo?.behavior,
            2,
          );
          await transport.execute(deploymentOperations.setCurrent, {
            namespace,
            deployment,
            target: { type: 'version', buildId: 'two' },
            conflictToken: await token(),
          });
          assert.equal(
            (
              await describeBuild(
                pinned.workflowId,
                pinned.firstExecutionRunId,
                AbortSignal.timeout(5000),
              )
            ).workflowExecutionInfo?.versioningInfo?.deploymentVersion?.buildId,
            'one',
          );
          const drainage = proto.temporal.api.enums.v1.VersionDrainageStatus;
          const observeDrainage = async (signal: AbortSignal) => {
            const version = await transport.execute(
              deploymentOperations.describeVersion,
              { namespace, deployment, buildId: 'one' },
              { signal },
            );
            const info = wireRecordSchema.parse(
              version.workerDeploymentVersionInfo,
            );
            return wireRecordSchema.parse(info.drainageInfo ?? {}).status;
          };
          await until(
            'the old build remains draining with an open pinned workflow',
            observeDrainage,
            (status) => status === drainage.VERSION_DRAINAGE_STATUS_DRAINING,
          );

          const execution: WorkflowExecution = {
            kind: 'workflow-execution',
            connectionId: 'fixture',
            namespace,
            workflowId: migrating.workflowId,
            runId: migrating.firstExecutionRunId,
          };
          const describe = () =>
            transport.execute(workflowOperations.describe, {
              selector: execution,
            });
          await transport.execute(workflowControlOperations.changeVersion, {
            execution,
            override: { type: 'pinned', deployment, buildId: 'one' },
          });
          const retained = await describe();
          assert.deepEqual(retained.versioningOverride, {
            type: 'pinned',
            version: { deployment, buildId: 'one' },
            behavior: 1,
          });
          const change = await transport.execute(
            workflowControlOperations.changeVersion,
            {
              execution,
              override: { type: 'one-time', deployment, buildId: 'two' },
            },
          );
          assert.equal(change.outcome, 'accepted');
          assert.deepEqual((await describe()).versioningOverride, {
            type: 'one-time',
            version: { deployment, buildId: 'two' },
          });
          await migrating.signal('finishProbe', 'complete');
          assert.equal(await migrating.result(), 'complete');
          const completed = await describeBuild(
            execution.workflowId,
            execution.runId,
            AbortSignal.timeout(5000),
          );
          assert.equal(
            completed.workflowExecutionInfo?.versioningInfo?.deploymentVersion
              ?.buildId,
            'two',
          );
          assert.deepEqual((await describe()).versioningOverride, {
            type: 'none',
          });

          await Promise.all(
            [pinned, upgrading].map(async (handle) => {
              await handle.signal('finishProbe', 'complete');
              assert.equal(await handle.result(), 'complete');
            }),
          );
          const previousHistory = await pinned.fetchHistory();
          const upgradedHistory = await upgrading.fetchHistory();
          const timer =
            proto.temporal.api.enums.v1.EventType.EVENT_TYPE_TIMER_STARTED;
          assert.ok(
            previousHistory.events?.every((event) => event.eventType !== timer),
          );
          assert.ok(
            upgradedHistory.events?.some((event) => event.eventType === timer),
          );
          await Worker.runReplayHistory(
            { workflowBundle: upgradedBundle },
            previousHistory,
          );
          await until(
            'the old build drains after its pinned work completes',
            observeDrainage,
            (status) => status === drainage.VERSION_DRAINAGE_STATUS_DRAINED,
          );
          return {
            deployment,
            buildIds: ['one', 'two'],
            workerInstanceKeys: instanceKeys,
            workerCount: workerCount.count,
            versionMetadataRoundTrip: true,
            pinnedRunId: pinned.firstExecutionRunId,
            autoUpgradeRunId: upgrading.firstExecutionRunId,
            missingBuildRejected: true,
            priorBuildDrained: true,
            oneTimeOverrideConsumed: true,
            previousBuildHistoryReplayed: true,
          };
        });
      });
    } finally {
      await secondary.close();
    }
  } finally {
    await primary.close();
  }
}

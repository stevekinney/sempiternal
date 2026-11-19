import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import { NativeConnection, Worker } from '@temporalio/worker';
import {
  deploymentOperations,
  wireRecordSchema,
  workerOperations,
} from 'temporal-web-core';
import type { OperationTransport } from 'temporal-web-core';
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
  const make = (
    connection: NativeConnection,
    buildId: string,
    behavior: 'PINNED' | 'AUTO_UPGRADE',
  ) =>
    Worker.create({
      connection,
      namespace,
      taskQueue,
      workflowBundle,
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
              client.connection.withAbortSignal(signal, () =>
                service.listWorkerDeployments({ namespace }),
              ),
            (result) =>
              result.workerDeployments.some(
                (deploymentEntry) => deploymentEntry.name === deployment,
              ),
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
            assert.equal(typeof result.conflictToken, 'string');
            return result.conflictToken as string;
          };
          await transport.execute(deploymentOperations.setCurrent, {
            namespace,
            deployment,
            buildId: 'one',
            conflictToken: await token(),
          });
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
          await transport.execute(deploymentOperations.setRamping, {
            namespace,
            deployment,
            buildId: 'two',
            conflictToken: await token(),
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
            buildId: 'two',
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
          await Promise.all(
            [pinned, upgrading].map((handle) =>
              handle.signal('finishProbe', 'complete'),
            ),
          );
          await Promise.all(
            [pinned, upgrading].map((handle) => handle.result()),
          );
          return {
            deployment,
            buildIds: ['one', 'two'],
            workerInstanceKeys: instanceKeys,
            pinnedRunId: pinned.firstExecutionRunId,
            autoUpgradeRunId: upgrading.firstExecutionRunId,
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

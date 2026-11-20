import type { WireRecord } from '../wire.js';
import proto from '@temporalio/proto';
import {
  deploymentOperations as deployment,
  workerOperations as worker,
} from '../operations/workers.js';
import type { TemporalConnection } from './connection.js';
import { normalizeMessage } from './protobuf.js';
import { accepted, createRpcAdapters, cursor, token } from './rpc.js';

const { api } = proto.temporal;
const service = api.workflowservice.v1;
const taskTypes = {
  workflow: api.enums.v1.TaskQueueType.TASK_QUEUE_TYPE_WORKFLOW,
  activity: api.enums.v1.TaskQueueType.TASK_QUEUE_TYPE_ACTIVITY,
  nexus: api.enums.v1.TaskQueueType.TASK_QUEUE_TYPE_NEXUS,
};

/** Install queue observation, Worker inventory, and modern deployment routing. */
export function createWorkerOperations(
  { connection, workflowService: rpc }: TemporalConnection,
  identity: string,
) {
  const { read, page, command } = createRpcAdapters(connection);
  return [
    read(
      worker.queueSection,
      async ({ queue, section }): Promise<WireRecord> => {
        const response = await rpc.describeTaskQueue({
          namespace: queue.namespace,
          taskQueue: { name: queue.taskQueue },
          taskQueueType: taskTypes[queue.taskType],
          reportStats: section === 'statistics',
          reportConfig: section === 'configuration',
        });
        const wire = normalizeMessage(
          service.DescribeTaskQueueResponse,
          response,
        );
        if (section === 'pollers') return { pollers: wire.pollers ?? [] };
        if (section === 'statistics')
          return {
            ...(wire.stats === undefined ? {} : { statistics: wire.stats }),
            ...(wire.statsByPriorityKey === undefined
              ? {}
              : { byPriority: wire.statsByPriorityKey }),
          };
        if (section === 'configuration')
          return {
            ...(wire.config === undefined
              ? {}
              : { configuration: wire.config }),
            ...(wire.effectiveRateLimit === undefined
              ? {}
              : { effectiveRateLimit: wire.effectiveRateLimit }),
          };
        return wire.versioningInfo === undefined
          ? {}
          : { versioningInfo: wire.versioningInfo };
      },
    ),
    command(worker.changeQueueConfiguration, async (input, _, send) => {
      const rate = (change: typeof input.queueRateLimit) =>
        change && {
          reason: change.reason,
          rateLimit:
            change.mode === 'set'
              ? { requestsPerSecond: change.requestsPerSecond }
              : undefined,
        };
      const response = await send(() =>
        rpc.updateTaskQueueConfig({
          namespace: input.queue.namespace,
          identity,
          taskQueue: input.queue.taskQueue,
          taskQueueType: taskTypes[input.queue.taskType],
          updateQueueRateLimit: rate(input.queueRateLimit),
          updateFairnessKeyRateLimitDefault: rate(
            input.defaultFairnessRateLimit,
          ),
          setFairnessWeightOverrides: input.fairnessWeights,
          unsetFairnessWeightOverrides: input.removeFairnessWeights,
        }),
      );
      return accepted(
        normalizeMessage(service.UpdateTaskQueueConfigResponse, response),
      );
    }),
    read(worker.partitions, async ({ queue }) =>
      normalizeMessage(
        service.ListTaskQueuePartitionsResponse,
        await rpc.listTaskQueuePartitions({
          namespace: queue.namespace,
          taskQueue: { name: queue.taskQueue },
        }),
      ),
    ),
    page(
      worker.list,
      async ({ namespace, query, pageSize, cursor: continuation }) => {
        const response = await rpc.listWorkers({
          namespace,
          query,
          pageSize,
          nextPageToken: token(continuation),
        });
        return {
          entries: response.workers.map((entry) =>
            normalizeMessage(
              api.worker.v1.WorkerListInfo,
              api.worker.v1.WorkerListInfo.create(entry),
            ),
          ),
          cursor: cursor(response.nextPageToken),
          observation: normalizeMessage(service.ListWorkersResponse, response),
        };
      },
    ),
    read(worker.count, async (input) =>
      normalizeMessage(
        service.CountWorkersResponse,
        await rpc.countWorkers(input),
      ),
    ),
    read(worker.describe, async (input) =>
      normalizeMessage(
        service.DescribeWorkerResponse,
        await rpc.describeWorker(input),
      ),
    ),
    command(worker.updateConfiguration, async (input, _, send) => {
      const {
        namespace,
        workerInstanceKey,
        workerGroupingKey,
        reason,
        workflowCacheSize,
      } = input;
      const response = await send(() =>
        rpc.updateWorkerConfig({
          namespace,
          identity,
          reason,
          workerConfig: { workflowCacheSize },
          updateMask: { paths: ['workflow_cache_size'] },
          selector: { workerInstanceKey },
          resourceId: workerGroupingKey,
        }),
      );
      return accepted(
        normalizeMessage(service.UpdateWorkerConfigResponse, response),
      );
    }),
    page(
      deployment.list,
      async ({ namespace, pageSize, cursor: continuation }) => {
        const response = await rpc.listWorkerDeployments({
          namespace,
          pageSize,
          nextPageToken: token(continuation),
        });
        const observation = normalizeMessage(
          service.ListWorkerDeploymentsResponse,
          response,
        );
        const schema =
          service.ListWorkerDeploymentsResponse.WorkerDeploymentSummary;
        return {
          entries: response.workerDeployments.map((entry) =>
            normalizeMessage(schema, schema.create(entry)),
          ),
          cursor: cursor(response.nextPageToken),
          observation,
        };
      },
    ),
    read(deployment.describe, async ({ namespace, deployment }) =>
      normalizeMessage(
        service.DescribeWorkerDeploymentResponse,
        await rpc.describeWorkerDeployment({
          namespace,
          deploymentName: deployment,
        }),
      ),
    ),
    read(
      deployment.describeVersion,
      async ({ namespace, deployment, buildId, reportTaskQueueStats }) =>
        normalizeMessage(
          service.DescribeWorkerDeploymentVersionResponse,
          await rpc.describeWorkerDeploymentVersion({
            namespace,
            deploymentVersion: { deploymentName: deployment, buildId },
            reportTaskQueueStats,
          }),
        ),
    ),
    command(
      deployment.create,
      async ({ deployment: deploymentName, ...input }, _, send) => {
        const response = await send(() =>
          rpc.createWorkerDeployment({ ...input, deploymentName, identity }),
        );
        return accepted(
          normalizeMessage(service.CreateWorkerDeploymentResponse, response),
          input.requestId,
        );
      },
    ),
    command(
      deployment.createVersion,
      async ({ deployment: deploymentName, buildId, ...input }, _, send) => {
        const response = await send(() =>
          rpc.createWorkerDeploymentVersion({
            ...input,
            deploymentVersion: { deploymentName, buildId },
            identity,
          }),
        );
        return accepted(
          normalizeMessage(
            service.CreateWorkerDeploymentVersionResponse,
            response,
          ),
          input.requestId,
        );
      },
    ),
    command(
      deployment.delete,
      async ({ namespace, deployment: deploymentName }, _, send) => {
        const response = await send(() =>
          rpc.deleteWorkerDeployment({ namespace, deploymentName, identity }),
        );
        return accepted(
          normalizeMessage(service.DeleteWorkerDeploymentResponse, response),
        );
      },
    ),
    command(
      deployment.deleteVersion,
      async (
        { namespace, deployment: deploymentName, buildId, skipDrainage },
        _,
        send,
      ) => {
        const response = await send(() =>
          rpc.deleteWorkerDeploymentVersion({
            namespace,
            deploymentVersion: { deploymentName, buildId },
            identity,
            skipDrainage,
          }),
        );
        return accepted(
          normalizeMessage(
            service.DeleteWorkerDeploymentVersionResponse,
            response,
          ),
        );
      },
    ),
    command(
      deployment.setManager,
      async (
        { namespace, deployment: deploymentName, conflictToken, change },
        _,
        send,
      ) => {
        const manager =
          change.kind === 'self'
            ? { self: true }
            : { managerIdentity: change.kind === 'set' ? change.identity : '' };
        const response = await send(() =>
          rpc.setWorkerDeploymentManager({
            ...manager,
            namespace,
            deploymentName,
            identity,
            conflictToken: token(conflictToken),
          }),
        );
        return accepted(
          normalizeMessage(
            service.SetWorkerDeploymentManagerResponse,
            response,
          ),
        );
      },
    ),
    command(
      deployment.setCurrent,
      async ({ deployment, conflictToken, ...input }, _, send) =>
        accepted(
          normalizeMessage(
            service.SetWorkerDeploymentCurrentVersionResponse,
            await send(() =>
              rpc.setWorkerDeploymentCurrentVersion({
                ...input,
                identity,
                deploymentName: deployment,
                conflictToken: token(conflictToken),
              }),
            ),
          ),
        ),
    ),
    command(
      deployment.setRamping,
      async ({ deployment, conflictToken, ...input }, _, send) =>
        accepted(
          normalizeMessage(
            service.SetWorkerDeploymentRampingVersionResponse,
            await send(() =>
              rpc.setWorkerDeploymentRampingVersion({
                ...input,
                identity,
                deploymentName: deployment,
                conflictToken: token(conflictToken),
              }),
            ),
          ),
        ),
    ),
    command(
      deployment.updateVersionMetadata,
      async ({ namespace, deployment, buildId, upsert, remove }, _, send) => {
        const upsertEntries =
          upsert &&
          Object.fromEntries(
            Object.entries(upsert).map(([key, payload]) => [
              key,
              api.common.v1.Payload.fromObject(payload),
            ]),
          );
        const response = await send(() =>
          rpc.updateWorkerDeploymentVersionMetadata({
            namespace,
            identity,
            deploymentVersion: { deploymentName: deployment, buildId },
            upsertEntries,
            removeEntries: remove,
          }),
        );
        return accepted(
          normalizeMessage(
            service.UpdateWorkerDeploymentVersionMetadataResponse,
            response,
          ),
        );
      },
    ),
  ];
}

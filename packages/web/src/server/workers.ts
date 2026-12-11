import { inspectDeploymentSummary } from '../task-queue.js';
import {
  inspectWorkerDescription,
  inspectWorkerSummary,
} from '../worker-information.js';
import { countSchema } from '../visibility.js';
import {
  inspectDeploymentDescription,
  inspectDeploymentVersionDescription,
  inspectTaskQueuePartitions,
  inspectTaskQueueSection,
} from '../task-queue.js';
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
    read(worker.queueSection, async ({ queue, section }) => {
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
      return inspectTaskQueueSection(section, wire);
    }),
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
      inspectTaskQueuePartitions(
        normalizeMessage(
          service.ListTaskQueuePartitionsResponse,
          await rpc.listTaskQueuePartitions({
            namespace: queue.namespace,
            taskQueue: { name: queue.taskQueue },
          }),
        ),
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
            inspectWorkerSummary(
              normalizeMessage(
                api.worker.v1.WorkerListInfo,
                api.worker.v1.WorkerListInfo.create(entry),
              ),
            ),
          ),
          cursor: cursor(response.nextPageToken),
          observation: normalizeMessage(service.ListWorkersResponse, response),
        };
      },
    ),
    read(worker.count, async (input) => {
      const observation = normalizeMessage(
        service.CountWorkersResponse,
        await rpc.countWorkers(input),
      );
      return countSchema.parse({
        count: observation.count ?? '0',
        observation,
      });
    }),
    read(worker.describe, async (input) =>
      inspectWorkerDescription(
        normalizeMessage(
          service.DescribeWorkerResponse,
          await rpc.describeWorker(input),
        ),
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
            inspectDeploymentSummary(
              normalizeMessage(schema, schema.create(entry)),
            ),
          ),
          cursor: cursor(response.nextPageToken),
          observation,
        };
      },
    ),
    read(deployment.describe, async ({ namespace, deployment }) =>
      inspectDeploymentDescription(
        normalizeMessage(
          service.DescribeWorkerDeploymentResponse,
          await rpc.describeWorkerDeployment({
            namespace,
            deploymentName: deployment,
          }),
        ),
      ),
    ),
    read(
      deployment.describeVersion,
      async ({ namespace, deployment, buildId, reportTaskQueueStats }) =>
        inspectDeploymentVersionDescription(
          normalizeMessage(
            service.DescribeWorkerDeploymentVersionResponse,
            await rpc.describeWorkerDeploymentVersion({
              namespace,
              deploymentVersion: { deploymentName: deployment, buildId },
              reportTaskQueueStats,
            }),
          ),
          reportTaskQueueStats === true,
        ),
    ),
    command(
      deployment.create,
      async ({ deployment: deploymentName, ...input }, _, send) => {
        const response = await send(() =>
          rpc.createWorkerDeployment({ ...input, deploymentName, identity }),
        );
        const observation = normalizeMessage(
          service.CreateWorkerDeploymentResponse,
          response,
        );
        return deployment.create.output.parse({
          ...accepted(observation, input.requestId),
          conflictToken: observation.conflictToken,
        });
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
        const observation = normalizeMessage(
          service.SetWorkerDeploymentManagerResponse,
          response,
        );
        return deployment.setManager.output.parse({
          ...accepted(observation),
          conflictToken: observation.conflictToken,
        });
      },
    ),
    command(
      deployment.setCurrent,
      async (
        { deployment: deploymentName, conflictToken, target, ...input },
        _,
        send,
      ) => {
        const observation = normalizeMessage(
          service.SetWorkerDeploymentCurrentVersionResponse,
          await send(() =>
            rpc.setWorkerDeploymentCurrentVersion({
              ...input,
              identity,
              deploymentName,
              buildId: target.type === 'version' ? target.buildId : '',
              conflictToken: token(conflictToken),
            }),
          ),
        );
        return deployment.setCurrent.output.parse({
          ...accepted(observation),
          conflictToken: observation.conflictToken,
        });
      },
    ),
    command(
      deployment.setRamping,
      async (
        { deployment: deploymentName, conflictToken, target, ...input },
        _,
        send,
      ) => {
        const observation = normalizeMessage(
          service.SetWorkerDeploymentRampingVersionResponse,
          await send(() =>
            rpc.setWorkerDeploymentRampingVersion({
              ...input,
              identity,
              deploymentName,
              buildId: target.type === 'version' ? target.buildId : '',
              conflictToken: token(conflictToken),
            }),
          ),
        );
        return deployment.setRamping.output.parse({
          ...accepted(observation),
          conflictToken: observation.conflictToken,
        });
      },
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

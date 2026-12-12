import type { Client } from '@temporalio/client';
import proto from '@temporalio/proto';
import {
  taskQueueVersioningOperations as operations,
  type TaskQueueVersioningOperationInput,
} from '../operations/task-queue-versioning.js';
import { normalizeMessage, time } from './protobuf.js';
import { accepted, createRpcAdapters, token } from './rpc.js';
import { wireRecordSchema } from '../wire.js';
import type { WireRecord } from '../wire.js';
import type { OperationInput } from '../operation.js';
import { TemporalOperationError } from '../protocol.js';

const service = proto.temporal.api.workflowservice.v1;
async function enabled<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (
      error instanceof Error &&
      'code' in error &&
      error.code === 7 &&
      /Worker versioning v0\.[12].*is disabled on this namespace/.test(
        error.message,
      )
    )
      throw new TemporalOperationError({
        code: 'DISABLED',
        operationId: 'task-queue.versioning-rules',
        message:
          'This Temporal namespace has disabled the legacy Worker Versioning APIs.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      });
    throw error;
  }
}
const records = wireRecordSchema.array().default([]);
const reachabilityNames = [
  'not-evaluated',
  'new-workflows',
  'existing-workflows',
  'open-workflows',
  'closed-workflows',
] as const;
const reachabilityName = (code: number) => reachabilityNames[code] ?? 'unknown';

function inspectRoutingRules(observation: WireRecord) {
  const timestamped = (entries: unknown) =>
    records.parse(entries).map(({ rule, createTime }) => {
      const timestamp = time(createTime);
      return { rule, ...(timestamp && { createTime: timestamp }) };
    });
  return operations.rules.output.parse({
    assignmentRules: timestamped(observation.assignmentRules),
    compatibleRedirectRules: timestamped(observation.compatibleRedirectRules),
    conflictToken: observation.conflictToken,
    observation,
  });
}

type Connection = Pick<Client, 'workflowService'> & {
  connection: Parameters<typeof createRpcAdapters>[0];
};

/** Install the legacy Build ID routing RPCs retained by Server 1.31.5+. */
export function createTaskQueueVersioningOperations({
  connection,
  workflowService: rpc,
}: Connection) {
  const { read, command } = createRpcAdapters(connection);
  return [
    read(operations.compatibility, async (input) => {
      const response = await enabled(rpc.getWorkerBuildIdCompatibility(input));
      const observation = normalizeMessage(
        service.GetWorkerBuildIdCompatibilityResponse,
        response,
      );
      return {
        majorVersionSets: (response.majorVersionSets ?? []).map((set) => {
          const buildIds = set.buildIds ?? [];
          const defaultBuildId = buildIds.at(-1);
          if (!defaultBuildId)
            throw new Error('Temporal returned an empty compatibility set');
          return { buildIds, defaultBuildId };
        }),
        observation,
      };
    }),
    read(operations.rules, async (input) => {
      const response = await enabled(rpc.getWorkerVersioningRules(input));
      const observation = normalizeMessage(
        service.GetWorkerVersioningRulesResponse,
        response,
      );
      return inspectRoutingRules(observation);
    }),
    read(operations.reachability, async (input) => {
      const response = await enabled(
        rpc.getWorkerTaskReachability({
          ...input,
          reachability:
            input.reachability === undefined
              ? undefined
              : reachabilityNames.indexOf(input.reachability),
        }),
      );
      const observation = normalizeMessage(
        service.GetWorkerTaskReachabilityResponse,
        response,
      );
      return operations.reachability.output.parse({
        buildIdReachability: (response.buildIdReachability ?? []).map(
          (entry) => ({
            buildId: entry.buildId,
            taskQueueReachability: (entry.taskQueueReachability ?? []).map(
              (queue) => ({
                taskQueue: queue.taskQueue,
                reachability: (queue.reachability ?? []).map(reachabilityName),
              }),
            ),
          }),
        ),
        observation,
      });
    }),
    command(operations.updateCompatibility, async (input, _, send) => {
      const response = await send(() =>
        enabled(
          rpc.updateWorkerBuildIdCompatibility(toCompatibilityRequest(input)),
        ),
      );
      return accepted(
        normalizeMessage(
          service.UpdateWorkerBuildIdCompatibilityResponse,
          response,
        ),
      );
    }),
    command(
      operations.updateRules,
      async (input: TaskQueueVersioningOperationInput, _, send) => {
        const request = toUpdateRequest(input);
        const response = await send(() =>
          enabled(rpc.updateWorkerVersioningRules(request)),
        );
        const observation = normalizeMessage(
          service.UpdateWorkerVersioningRulesResponse,
          response,
        );
        return {
          ...accepted(observation),
          ...inspectRoutingRules(observation),
        };
      },
    ),
  ];
}

function toCompatibilityRequest({
  namespace,
  taskQueue,
  change,
}: OperationInput<typeof operations.updateCompatibility>): Parameters<
  Connection['workflowService']['updateWorkerBuildIdCompatibility']
>[0] {
  const target = { namespace, taskQueue };
  switch (change.type) {
    case 'add-default-set':
      return { ...target, addNewBuildIdInNewDefaultSet: change.buildId };
    case 'add-compatible':
      return {
        ...target,
        addNewCompatibleBuildId: {
          newBuildId: change.buildId,
          existingCompatibleBuildId: change.existingCompatibleBuildId,
          makeSetDefault: change.makeSetDefault,
        },
      };
    case 'promote-set':
      return { ...target, promoteSetByBuildId: change.buildId };
    case 'promote-build-id':
      return { ...target, promoteBuildIdWithinSet: change.buildId };
    case 'merge-sets':
      return {
        ...target,
        mergeSets: {
          primarySetBuildId: change.primarySetBuildId,
          secondarySetBuildId: change.secondarySetBuildId,
        },
      };
  }
}

function toUpdateRequest(
  input: TaskQueueVersioningOperationInput,
): Parameters<Connection['workflowService']['updateWorkerVersioningRules']>[0] {
  const base = {
    namespace: input.namespace,
    taskQueue: input.taskQueue,
    conflictToken: token(input.conflictToken),
  };
  switch (input.operation.type) {
    case 'insert-assignment':
      return {
        ...base,
        insertAssignmentRule: {
          ruleIndex: input.operation.index,
          rule: nativeAssignmentRule(input.operation.rule),
        },
      };
    case 'replace-assignment':
      return {
        ...base,
        replaceAssignmentRule: {
          ruleIndex: input.operation.index,
          rule: nativeAssignmentRule(input.operation.rule),
        },
      };
    case 'delete-assignment':
      return {
        ...base,
        deleteAssignmentRule: {
          ruleIndex: input.operation.index,
          force: input.operation.force,
        },
      };
    case 'add-redirect':
      return {
        ...base,
        addCompatibleRedirectRule: { rule: input.operation.rule },
      };
    case 'replace-redirect':
      return {
        ...base,
        replaceCompatibleRedirectRule: { rule: input.operation.rule },
      };
    case 'delete-redirect':
      return {
        ...base,
        deleteCompatibleRedirectRule: {
          sourceBuildId: input.operation.sourceBuildId,
        },
      };
    case 'commit-build-id':
      return {
        ...base,
        commitBuildId: {
          targetBuildId: input.operation.buildId,
          force: input.operation.force,
        },
      };
  }
}

function nativeAssignmentRule(rule: {
  targetBuildId: string;
  percentageRamp?: { rampPercentage: number };
}) {
  return rule.percentageRamp === undefined
    ? { targetBuildId: rule.targetBuildId }
    : {
        targetBuildId: rule.targetBuildId,
        percentageRamp: rule.percentageRamp,
      };
}

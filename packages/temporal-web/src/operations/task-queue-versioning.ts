import { z } from 'zod';
import { defineOperation } from '../operation.js';
import type { ConnectionContext, ResourceReference } from '../references.js';
import { base64Schema, preciseTimeSchema, wireRecordSchema } from '../wire.js';
import { acknowledgementSchema } from '../workflow.js';
import { name, namespaceInput, rawCommand } from './shared.js';

const taskQueueReference = (
  input: { namespace: string; taskQueue: string },
  { connectionId }: ConnectionContext,
): ResourceReference => ({
  kind: 'task-queue',
  connectionId,
  namespace: input.namespace,
  taskQueue: input.taskQueue,
  taskType: 'workflow',
});
const taskQueue = z.strictObject({ ...namespaceInput, taskQueue: name });
const buildId = z.string().min(1).max(512);
const rampPercentage = z.number().min(0).max(100);
const assignmentRule = z.strictObject({
  targetBuildId: buildId,
  percentageRamp: z.strictObject({ rampPercentage }).optional(),
});
const redirectRule = z.strictObject({
  sourceBuildId: buildId,
  targetBuildId: buildId,
});
const timestampedAssignmentRule = z.strictObject({
  rule: assignmentRule.extend({
    percentageRamp: z
      .strictObject({ rampPercentage: rampPercentage.default(0) })
      .optional(),
  }),
  createTime: preciseTimeSchema.optional(),
});
const timestampedRedirectRule = z.strictObject({
  rule: redirectRule,
  createTime: preciseTimeSchema.optional(),
});
const reachability = z.enum([
  'not-evaluated',
  'new-workflows',
  'existing-workflows',
  'open-workflows',
  'closed-workflows',
  'unknown',
]);
const routingRules = {
  assignmentRules: z.array(timestampedAssignmentRule),
  compatibleRedirectRules: z.array(timestampedRedirectRule),
  conflictToken: base64Schema,
};
const compatibilityChange = z.discriminatedUnion('type', [
  z.strictObject({ type: z.literal('add-default-set'), buildId }),
  z.strictObject({
    type: z.literal('add-compatible'),
    buildId,
    existingCompatibleBuildId: buildId,
    makeSetDefault: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal('promote-set'), buildId }),
  z.strictObject({ type: z.literal('promote-build-id'), buildId }),
  z.strictObject({
    type: z.literal('merge-sets'),
    primarySetBuildId: buildId,
    secondarySetBuildId: buildId,
  }),
]);
const operation = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('insert-assignment'),
    index: z.number().int().nonnegative(),
    rule: assignmentRule,
  }),
  z.strictObject({
    type: z.literal('replace-assignment'),
    index: z.number().int().nonnegative(),
    rule: assignmentRule,
  }),
  z.strictObject({
    type: z.literal('delete-assignment'),
    index: z.number().int().nonnegative(),
    force: z.boolean().optional(),
  }),
  z.strictObject({ type: z.literal('add-redirect'), rule: redirectRule }),
  z.strictObject({ type: z.literal('replace-redirect'), rule: redirectRule }),
  z.strictObject({
    type: z.literal('delete-redirect'),
    sourceBuildId: buildId,
  }),
  z.strictObject({
    type: z.literal('commit-build-id'),
    buildId,
    force: z.boolean().optional(),
  }),
]);

export const taskQueueVersioningOperations = {
  compatibility: defineOperation({
    id: 'task-queue.build-id-compatibility',
    family: 'task-queue-versioning',
    behavior: 'read',
    input: z.strictObject({
      ...taskQueue.shape,
      maxSets: z.number().int().nonnegative().default(0),
    }),
    output: z.strictObject({
      majorVersionSets: z.array(
        z.strictObject({
          buildIds: z.array(buildId).min(1),
          defaultBuildId: buildId,
        }),
      ),
      observation: wireRecordSchema,
    }),
    reference: taskQueueReference,
  }),
  rules: defineOperation({
    id: 'task-queue.versioning-rules',
    family: 'task-queue-versioning',
    behavior: 'read',
    input: taskQueue,
    output: z.strictObject({
      ...routingRules,
      observation: wireRecordSchema,
    }),
    reference: taskQueueReference,
  }),
  updateCompatibility: rawCommand(
    {
      id: 'task-queue.update-build-id-compatibility',
      input: taskQueue.extend({ change: compatibilityChange }),
      reference: taskQueueReference,
    },
    ['task-queue.build-id-compatibility'],
  ),
  reachability: defineOperation({
    id: 'task-queue.build-id-reachability',
    family: 'task-queue-versioning',
    behavior: 'read',
    input: z.strictObject({
      ...namespaceInput,
      buildIds: z.array(buildId).min(1).max(100),
      taskQueues: z.tuple([name]),
      reachability: z
        .enum(['existing-workflows', 'open-workflows', 'closed-workflows'])
        .optional(),
    }),
    output: z.strictObject({
      buildIdReachability: z.array(
        z.strictObject({
          buildId,
          taskQueueReachability: z.array(
            z.strictObject({
              taskQueue: name,
              reachability: z.array(reachability),
            }),
          ),
        }),
      ),
      observation: wireRecordSchema,
    }),
    reference: ({ namespace, taskQueues: [taskQueue] }, context) =>
      taskQueueReference({ namespace, taskQueue }, context),
  }),
  updateRules: defineOperation({
    id: 'task-queue.update-versioning-rules',
    family: 'task-queue-versioning',
    behavior: 'command',
    idempotency: 'operation-specific',
    invalidates: ['task-queue.versioning-rules'],
    input: taskQueue.extend({ conflictToken: base64Schema, operation }),
    output: acknowledgementSchema.extend(routingRules),
    reference: taskQueueReference,
  }),
};

export type TaskQueueVersioningOperation = z.output<typeof operation>;
export type TaskQueueVersioningOperationInput = z.output<
  typeof taskQueueVersioningOperations.updateRules.input
>;
export const taskQueueVersioningOperationSchema = operation;

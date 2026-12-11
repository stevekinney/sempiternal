import { deploymentSummarySchema } from '../task-queue.js';
import {
  workerDescriptionSchema,
  workerSummarySchema,
} from '../worker-information.js';
import { countSchema } from '../visibility.js';
import { z } from 'zod';
import {
  defineOperation,
  type OperationTransport,
  type RequestOptions,
} from '../operation.js';
import {
  deploymentDescriptionSchema,
  deploymentVersionDescriptionSchema,
  taskQueuePartitionsSchema,
  isTaskQueueSection,
  queueSectionSchema,
  taskQueueSectionSchema,
  type TaskQueueSection,
} from '../task-queue.js';
import type {
  ConnectionContext,
  ResourceReference,
  TaskQueueReference,
} from '../references.js';
import { taskQueueReferenceSchema } from '../references.js';
import { base64Schema, payloadSchema } from '../wire.js';
import { acknowledgementSchema, pageInput } from '../workflow.js';
import {
  criteria,
  name,
  namespaceInput,
  namespaceReference,
  operationalPage,
  pagedRead,
  rawCommand,
  requestId,
} from './shared.js';

const queue = { queue: taskQueueReferenceSchema };
const queueReference = ({ queue }: { queue: TaskQueueReference }) => queue;
const workerReference = (
  {
    namespace,
    workerInstanceKey,
  }: { namespace: string; workerInstanceKey: string },
  { connectionId }: ConnectionContext,
): ResourceReference => ({
  kind: 'worker',
  connectionId,
  namespace,
  workerInstanceKey,
});
const deploymentReference = (
  { namespace, deployment }: { namespace: string; deployment: string },
  { connectionId }: ConnectionContext,
): ResourceReference => ({
  kind: 'deployment',
  connectionId,
  namespace,
  deployment,
});
const versionReference = (
  {
    namespace,
    deployment,
    buildId,
  }: { namespace: string; deployment: string; buildId: string },
  { connectionId }: ConnectionContext,
): ResourceReference => ({
  kind: 'deployment-version',
  connectionId,
  namespace,
  deployment,
  buildId,
});
const deployment = { ...namespaceInput, deployment: name };
const version = { ...deployment, buildId: name };
const routingChange = {
  ...deployment,
  target: z.discriminatedUnion('type', [
    z.strictObject({ type: z.literal('version'), buildId: name }),
    z.strictObject({ type: z.literal('unversioned') }),
  ]),
  conflictToken: base64Schema.min(1),
  ignoreMissingTaskQueues: z.boolean().optional(),
  allowNoPollers: z.boolean().optional(),
};
const deploymentInvalidations = ['deployment.describe', 'deployment.list'];
const versionInvalidations = [
  'deployment.describe-version',
  ...deploymentInvalidations,
];

const rateChange = z.discriminatedUnion('mode', [
  z.strictObject({
    mode: z.literal('set'),
    requestsPerSecond: z.number().nonnegative(),
    reason: name,
  }),
  z.strictObject({ mode: z.literal('reset'), reason: name }),
]);
const queueConfiguration = z
  .strictObject({
    ...queue,
    queueRateLimit: rateChange.optional(),
    defaultFairnessRateLimit: rateChange.optional(),
    fairnessWeights: z.record(name, z.number().positive()).optional(),
    removeFairnessWeights: z.array(name).max(100).optional(),
  })
  .superRefine((input, context) => {
    if (
      input.removeFairnessWeights?.some((key) =>
        Object.hasOwn(input.fairnessWeights ?? {}, key),
      )
    ) {
      context.addIssue({
        code: 'custom',
        message:
          'A fairness key cannot be both set and removed in one request.',
      });
    }
  });
export const workerOperations = {
  queueSection: defineOperation({
    id: 'task-queue.section',
    family: 'task-queue',
    behavior: 'read',
    output: taskQueueSectionSchema,
    input: z.strictObject({ ...queue, section: queueSectionSchema }),
    reference: queueReference,
  }),
  changeQueueConfiguration: rawCommand(
    {
      id: 'task-queue.change-configuration',
      input: queueConfiguration,
      reference: queueReference,
    },
    ['task-queue.section'],
  ),
  partitions: defineOperation({
    id: 'task-queue.partitions',
    family: 'task-queue',
    behavior: 'read',
    output: taskQueuePartitionsSchema,
    input: z.strictObject(queue),
    reference: queueReference,
  }),
  list: defineOperation({
    id: 'worker.list',
    family: 'worker',
    behavior: 'read',
    output: operationalPage.extend({ entries: z.array(workerSummarySchema) }),
    input: z.strictObject(criteria),
    reference: namespaceReference,
  }),
  count: defineOperation({
    id: 'worker.count',
    family: 'worker',
    behavior: 'read',
    output: countSchema,
    input: z.strictObject({ ...namespaceInput, query: criteria.query }),
    reference: namespaceReference,
  }),
  describe: defineOperation({
    id: 'worker.describe',
    family: 'worker',
    behavior: 'read',
    output: workerDescriptionSchema,
    input: z.strictObject({ ...namespaceInput, workerInstanceKey: name }),
    reference: workerReference,
  }),
  updateConfiguration: rawCommand(
    {
      id: 'worker.update-configuration',
      input: z.strictObject({
        ...namespaceInput,
        workerInstanceKey: name,
        workerGroupingKey: name,
        reason: name,
        workflowCacheSize: z.number().int().min(0).max(2_147_483_647),
      }),
      reference: workerReference,
    },
    ['worker.describe'],
  ),
};
const routingAcknowledgement = acknowledgementSchema.extend({
  conflictToken: base64Schema.min(1),
});

export const deploymentOperations = {
  list: pagedRead(
    {
      id: 'deployment.list',
      input: z.strictObject({ ...namespaceInput, ...pageInput }),
      reference: namespaceReference,
    },
    deploymentSummarySchema,
  ),
  describe: defineOperation({
    id: 'deployment.describe',
    family: 'deployment',
    behavior: 'read',
    output: deploymentDescriptionSchema,
    input: z.strictObject(deployment),
    reference: deploymentReference,
  }),
  describeVersion: defineOperation({
    id: 'deployment.describe-version',
    family: 'deployment',
    behavior: 'read',
    output: deploymentVersionDescriptionSchema,
    input: z.strictObject({
      ...version,
      reportTaskQueueStats: z.boolean().optional(),
    }),
    reference: versionReference,
  }),
  create: defineOperation({
    id: 'deployment.create',
    input: z.strictObject({ ...deployment, ...requestId }),
    reference: deploymentReference,
    family: 'deployment',
    behavior: 'command',
    idempotency: 'request-id',
    output: routingAcknowledgement,
    invalidates: deploymentInvalidations,
    correlation: ({ requestId }) => ({ requestId }),
  }),
  createVersion: rawCommand(
    {
      id: 'deployment.create-version',
      input: z.strictObject({ ...version, ...requestId }),
      reference: versionReference,
    },
    versionInvalidations,
    'request-id',
  ),
  delete: rawCommand(
    {
      id: 'deployment.delete',
      input: z.strictObject(deployment),
      reference: deploymentReference,
    },
    deploymentInvalidations,
  ),
  deleteVersion: rawCommand(
    {
      id: 'deployment.delete-version',
      input: z.strictObject({
        ...version,
        skipDrainage: z.boolean().optional(),
      }),
      reference: versionReference,
    },
    versionInvalidations,
  ),
  setManager: defineOperation({
    id: 'deployment.set-manager',
    input: z.strictObject({
      ...deployment,
      conflictToken: base64Schema.optional(),
      change: z.discriminatedUnion('kind', [
        z.strictObject({ kind: z.literal('self') }),
        z.strictObject({ kind: z.literal('set'), identity: name }),
        z.strictObject({ kind: z.literal('clear') }),
      ]),
    }),
    reference: deploymentReference,
    family: 'deployment',
    behavior: 'command',
    idempotency: 'none',
    output: routingAcknowledgement,
    invalidates: deploymentInvalidations,
  }),
  updateVersionMetadata: rawCommand(
    {
      id: 'deployment.update-version-metadata',
      input: z.strictObject({
        ...version,
        upsert: z.record(name, payloadSchema).optional(),
        remove: z.array(name).max(128).optional(),
      }),
      reference: versionReference,
    },
    ['deployment.describe-version'],
  ),
  setCurrent: defineOperation({
    id: 'deployment.set-current',
    input: z.strictObject(routingChange),
    reference: deploymentReference,
    family: 'deployment',
    behavior: 'command',
    idempotency: 'operation-specific',
    output: routingAcknowledgement,
    invalidates: ['deployment.describe', 'task-queue.section'],
  }),
  setRamping: defineOperation({
    id: 'deployment.set-ramping',
    input: z.strictObject({
      ...routingChange,
      percentage: z.number().min(0).max(100),
    }),
    reference: deploymentReference,
    family: 'deployment',
    behavior: 'command',
    idempotency: 'operation-specific',
    output: routingAcknowledgement,
    invalidates: ['deployment.describe', 'task-queue.section'],
  }),
};

/** Read a queue section and infer its result from the requested section. */
export async function readTaskQueueSection<
  Section extends z.infer<typeof queueSectionSchema>,
>(
  transport: OperationTransport,
  queue: TaskQueueReference,
  section: Section,
  options?: RequestOptions,
): Promise<TaskQueueSection<Section>> {
  const result = await transport.execute(
    workerOperations.queueSection,
    { queue, section },
    options,
  );
  if (!isTaskQueueSection(result, section))
    throw new Error(
      `Expected task queue section ${section}, received ${result.section}`,
    );
  return result;
}

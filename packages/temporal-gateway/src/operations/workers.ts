import { z } from 'zod';
import type {
  ConnectionContext,
  ResourceReference,
  TaskQueueReference,
} from '../references.js';
import { taskQueueReferenceSchema } from '../references.js';
import { base64Schema, payloadSchema } from '../wire.js';
import { pageInput } from '../workflow.js';
import {
  criteria,
  name,
  namespaceInput,
  namespaceReference,
  pagedRead,
  rawCommand,
  rawRead,
  requestId,
} from './shared.js';

export const queueSectionSchema = z.enum([
  'pollers',
  'statistics',
  'configuration',
  'routing',
]);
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
  buildId: z.string().max(2048),
  conflictToken: base64Schema,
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
  queueSection: rawRead({
    id: 'task-queue.section',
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
  partitions: rawRead({
    id: 'task-queue.partitions',
    input: z.strictObject(queue),
    reference: queueReference,
  }),
  list: pagedRead({
    id: 'worker.list',
    input: z.strictObject(criteria),
    reference: namespaceReference,
  }),
  count: rawRead({
    id: 'worker.count',
    input: z.strictObject({ ...namespaceInput, query: criteria.query }),
    reference: namespaceReference,
  }),
  describe: rawRead({
    id: 'worker.describe',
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
export const deploymentOperations = {
  list: pagedRead({
    id: 'deployment.list',
    input: z.strictObject({ ...namespaceInput, ...pageInput }),
    reference: namespaceReference,
  }),
  describe: rawRead({
    id: 'deployment.describe',
    input: z.strictObject(deployment),
    reference: deploymentReference,
  }),
  describeVersion: rawRead({
    id: 'deployment.describe-version',
    input: z.strictObject({
      ...version,
      reportTaskQueueStats: z.boolean().optional(),
    }),
    reference: versionReference,
  }),
  create: rawCommand(
    {
      id: 'deployment.create',
      input: z.strictObject({ ...deployment, ...requestId }),
      reference: deploymentReference,
    },
    deploymentInvalidations,
    'request-id',
  ),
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
  setManager: rawCommand(
    {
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
    },
    deploymentInvalidations,
  ),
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
  setCurrent: rawCommand(
    {
      id: 'deployment.set-current',
      input: z.strictObject(routingChange),
      reference: deploymentReference,
    },
    ['deployment.describe', 'task-queue.section'],
    'operation-specific',
  ),
  setRamping: rawCommand(
    {
      id: 'deployment.set-ramping',
      input: z.strictObject({
        ...routingChange,
        percentage: z.number().min(0).max(100),
      }),
      reference: deploymentReference,
    },
    ['deployment.describe', 'task-queue.section'],
    'operation-specific',
  ),
};

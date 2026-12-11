import { z } from 'zod';
import { checksumArtifact } from './artifact-checksum.js';
import { defineOperation } from './operation.js';
import type { Operation } from './operation.js';
import { activityOperations } from './operations/activities.js';
import {
  batchOperations,
  namespaceOperations,
  scheduleOperations,
} from './operations/administration.js';
import { clusterOperations } from './operations/cluster.js';
import { nexusOperations } from './operations/nexus.js';
import { deploymentOperations } from './operations/workers.js';
import { workflowControlOperations } from './operations/workflow-controls.js';
import { identifierSchema, resourceReferenceSchema } from './references.js';
import type { ConnectionContext } from './references.js';
import { wireValueSchema } from './wire.js';
import { acknowledgementSchema, workflowOperations } from './workflow.js';

function plannedCommand<
  const Id extends string,
  Input extends z.ZodType,
  Output extends z.ZodType,
  PlanInput extends z.ZodType,
>(id: Id, operation: Operation<Input, Output>, input: PlanInput) {
  if (id !== operation.descriptor.id)
    throw new Error(`Mismatched plan operation ${id}`);
  return {
    id,
    descriptor: operation.descriptor,
    schema: z.strictObject({ operation: z.literal(id), input }),
    reference: (value: unknown, context: ConnectionContext) =>
      operation.reference(operation.input.parse(value), context),
    correlation: (value: unknown) =>
      operation.correlation?.(operation.input.parse(value)),
  };
}

function command<
  const Id extends string,
  Input extends z.ZodType,
  Output extends z.ZodType,
>(id: Id, operation: Operation<Input, Output>) {
  return plannedCommand(id, operation, operation.input);
}

const plannedCommands = [
  plannedCommand(
    'workflow.terminate',
    workflowOperations.terminate,
    workflowOperations.terminate.input.omit({ details: true }),
  ),
  command(
    'workflow.request-cancellation',
    workflowOperations.requestCancellation,
  ),
  command('workflow.delete', workflowControlOperations.delete),
  command('batch.start', batchOperations.start),
  command('batch.stop', batchOperations.stop),
  command('standalone-activity.cancel', activityOperations.requestCancellation),
  command('standalone-activity.terminate', activityOperations.terminate),
  command('standalone-activity.delete', activityOperations.delete),
  command('standalone-activity.reset', activityOperations.reset),
  command('standalone-nexus.cancel', nexusOperations.cancel),
  command('standalone-nexus.terminate', nexusOperations.terminate),
  command('standalone-nexus.delete', nexusOperations.delete),
  command('schedule.delete', scheduleOperations.delete),
  command('schedule.patch', scheduleOperations.patch),
  command('namespace.delete', namespaceOperations.delete),
  command(
    'namespace.remove-search-attributes',
    namespaceOperations.removeSearchAttributes,
  ),
  command('workflow-rule.delete', namespaceOperations.deleteRule),
  command('nexus-endpoint.delete', nexusOperations.deleteEndpoint),
  command('deployment.delete', deploymentOperations.delete),
  command('deployment.delete-version', deploymentOperations.deleteVersion),
  command('cluster.remove', clusterOperations.remove),
] as const;
const commandsById = new Map(
  plannedCommands.map((entry) => [entry.id, entry] as const),
);
export function canReviewOperation(operationId: string) {
  return (
    operationId === 'workflow.reset' ||
    plannedCommands.some(({ id }) => id === operationId)
  );
}
const [firstPlannedCommand, ...remainingPlannedCommands] = plannedCommands;
const request = z.discriminatedUnion('operation', [
  firstPlannedCommand.schema,
  ...remainingPlannedCommands.map((entry) => entry.schema),
]);

export function operationPlanCommand(
  id: z.output<typeof request>['operation'],
) {
  const command = commandsById.get(id);
  if (!command) throw new Error(`Unknown planned command ${id}`);
  return command;
}

const selection = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('exact'),
    count: z.number().int().positive(),
  }),
  z.strictObject({
    type: z.literal('frozen-query'),
    count: z.number().int().positive(),
    query: z.string().min(1),
  }),
  z.strictObject({ type: z.literal('live-query'), query: z.string().min(1) }),
]);
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const content = z.strictObject({
  version: z.literal(1),
  connectionId: identifierSchema,
  request,
  selection,
  preconditions: z.array(
    z.strictObject({
      resource: resourceReferenceSchema,
      stateCode: z.number().int().optional(),
      namespaceId: identifierSchema.optional(),
      clusterId: identifierSchema.optional(),
      revision: z.string().min(1).optional(),
      observationDigest: digest.optional(),
      estimatedActions: z.number().int().nonnegative().optional(),
      startTime: wireValueSchema.optional(),
    }),
  ),
  preparedAt: z.number().int().positive(),
  expiresAt: z.number().int().positive(),
  limitations: z.array(z.string()),
});

/** An expiring snapshot of a destructive or bulk request and its reviewed evidence. */
export const operationPlanSchema = content.extend({ digest });
export type OperationPlan = z.output<typeof operationPlanSchema>;
export const operationPlanLifetime = 5 * 60 * 1000;

export async function sealOperationPlan(
  value: z.input<typeof content>,
): Promise<OperationPlan> {
  const parsed = content.parse(value);
  return { ...parsed, digest: await checksumArtifact(parsed) };
}

/** Verify the bytes covered by a plan's digest. The host authorizes apply separately. */
export async function verifyOperationPlan(
  value: unknown,
): Promise<OperationPlan> {
  const plan = operationPlanSchema.parse(value);
  const { digest, ...body } = plan;
  if (digest !== (await checksumArtifact(body)))
    throw new Error('Operation plan digest does not match its contents.');
  return plan;
}

function reference(
  action: z.output<typeof request>,
  context: ConnectionContext,
) {
  return operationPlanCommand(action.operation).reference(
    action.input,
    context,
  );
}

/** Prepare and apply plans through the same authorization and Temporal adapters as direct commands. */
export const operationPlanOperations = {
  prepare: defineOperation({
    id: 'plan.prepare',
    family: 'plan',
    behavior: 'read',
    input: z.strictObject({
      request,
      queryMode: z.enum(['freeze', 'live']).optional(),
    }),
    output: operationPlanSchema,
    reference: ({ request }, context) => reference(request, context),
  }),
  show: defineOperation({
    id: 'plan.show',
    family: 'plan',
    behavior: 'read',
    input: z.strictObject({ plan: operationPlanSchema }),
    output: operationPlanSchema,
    reference: ({ plan }, context) => reference(plan.request, context),
  }),
  apply: defineOperation({
    id: 'plan.apply',
    family: 'plan',
    behavior: 'command',
    input: z.strictObject({ plan: operationPlanSchema, confirm: digest }),
    output: acknowledgementSchema,
    reference: ({ plan }, context) => reference(plan.request, context),
    correlation: ({ plan }) =>
      operationPlanCommand(plan.request.operation).correlation(
        plan.request.input,
      ) ??
      ('jobId' in plan.request.input
        ? { jobId: plan.request.input.jobId }
        : undefined),
    invalidates: [
      ...new Set(
        plannedCommands.flatMap(({ descriptor }) => descriptor.invalidates),
      ),
    ],
  }),
};

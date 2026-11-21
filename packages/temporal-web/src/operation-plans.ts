import { z } from 'zod';
import { checksumArtifact } from './artifact-checksum.js';
import { defineOperation } from './operation.js';
import { batchOperations } from './operations/administration.js';
import { workflowControlOperations } from './operations/workflow-controls.js';
import { identifierSchema, resourceReferenceSchema } from './references.js';
import type { ConnectionContext } from './references.js';
import { wireValueSchema } from './wire.js';
import { acknowledgementSchema, workflowOperations } from './workflow.js';

const batchStart = z.strictObject({
  operation: z.literal('batch.start'),
  input: batchOperations.start.input,
});
const request = z.discriminatedUnion('operation', [
  z.strictObject({
    operation: z.literal('workflow.terminate'),
    input: workflowOperations.terminate.input.omit({ details: true }),
  }),
  z.strictObject({
    operation: z.literal('workflow.delete'),
    input: workflowControlOperations.delete.input,
  }),
  batchStart,
  z.strictObject({
    operation: z.literal('batch.stop'),
    input: batchOperations.stop.input,
  }),
]);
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
  return 'execution' in action.input
    ? action.input.execution
    : batchOperations.stop.reference(action.input, context);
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
  apply: defineOperation({
    id: 'plan.apply',
    family: 'plan',
    behavior: 'command',
    input: z.strictObject({ plan: operationPlanSchema, confirm: digest }),
    output: acknowledgementSchema,
    reference: ({ plan }, context) => reference(plan.request, context),
    correlation: ({ plan }) =>
      'jobId' in plan.request.input
        ? { jobId: plan.request.input.jobId }
        : undefined,
    invalidates: [
      ...new Set([
        ...workflowOperations.terminate.descriptor.invalidates,
        ...workflowControlOperations.delete.descriptor.invalidates,
        ...batchOperations.start.descriptor.invalidates,
        ...batchOperations.stop.descriptor.invalidates,
      ]),
    ],
  }),
};

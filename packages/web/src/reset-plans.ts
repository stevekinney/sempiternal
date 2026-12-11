import { z } from 'zod';
import { checksumArtifact } from './artifact-checksum.js';
import { historyEventHeaderSchema } from './history-events.js';
import { defineOperation } from './operation.js';
import { workflowExecutionSchema } from './references.js';
import { workflowOperations, pageInput } from './workflow.js';
import { base64Schema } from './wire.js';

const { prepareReset, reset } = workflowOperations;
const eligibleTypes = new Set([6, 7, 8, 9]);

export function isResetBoundary(eventType: number | undefined) {
  return eventType !== undefined && eligibleTypes.has(eventType);
}
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const body = z.strictObject({
  version: z.literal(1),
  prepared: prepareReset.output,
  expiresAt: z.number().int().positive(),
});
/** A reviewable, expiring snapshot of a reset target and its observed preconditions. */
export const resetPlanSchema = body.extend({ digest });
export type ResetPlan = z.output<typeof resetPlanSchema>;

/** Check the integrity of a portable reset plan before displaying or applying it. */
export async function verifyResetPlan(value: unknown): Promise<ResetPlan> {
  const plan = resetPlanSchema.parse(value);
  const { digest, ...content } = plan;
  if (digest !== (await checksumArtifact(content)))
    throw new Error('Reset plan digest does not match its contents.');
  return plan;
}

export async function sealResetPlan(
  prepared: z.output<typeof prepareReset.output>,
): Promise<ResetPlan> {
  const content = body.parse({
    version: 1,
    prepared,
    expiresAt: prepared.observedAt + 5 * 60 * 1000,
  });
  return { ...content, digest: await checksumArtifact(content) };
}

const header = historyEventHeaderSchema.extend({
  type: z
    .string()
    .describe('Readable History event name, such as workflow-task-completed.'),
});
const discovery = z.strictObject({
  execution: workflowExecutionSchema,
  ...pageInput,
});
/** Discover recorded reset points, prepare a plan, and apply a confirmed plan. */
export const resetPlanOperations = {
  discover: defineOperation({
    id: 'workflow.reset-points',
    family: 'workflow',
    behavior: 'read',
    input: discovery,
    output: z.strictObject({
      execution: workflowExecutionSchema,
      points: z.array(
        z.strictObject({
          boundary: header.required({ eventType: true }),
          previous: header.optional(),
          next: header.optional(),
        }),
      ),
      cursor: base64Schema.optional(),
    }),
    reference: ({ execution }) => execution,
  }),
  prepare: defineOperation({
    id: 'workflow.reset-plan',
    family: 'workflow',
    behavior: 'read',
    input: prepareReset.input,
    output: resetPlanSchema,
    reference: ({ execution }) => execution,
  }),
  apply: defineOperation({
    id: 'workflow.apply-reset-plan',
    family: 'workflow',
    behavior: 'command',
    input: z.strictObject({ plan: resetPlanSchema, confirm: digest }),
    output: reset.output,
    reference: ({ plan }) => plan.prepared.input.execution,
    correlation: ({ plan }) => ({ requestId: plan.prepared.input.requestId }),
    idempotency: reset.descriptor.idempotency,
    invalidates: reset.descriptor.invalidates,
  }),
};

import { z } from 'zod';
import { checksumArtifact } from './artifact-checksum.js';
import { defineOperation } from './operation.js';
import { identifierSchema, taskQueueReferenceSchema } from './references.js';
import { acknowledgementSchema } from './workflow.js';

const workerFleetDesiredSchema = z.strictObject({
  queue: taskQueueReferenceSchema,
  replicas: z.number().int().min(0).max(10_000),
});
export type WorkerFleetDesired = z.output<typeof workerFleetDesiredSchema>;
export const workerFleetObservationSchema = z.strictObject({
  fleetId: identifierSchema,
  replicas: z.number().int().min(0).max(10_000),
  revision: identifierSchema,
});
export type WorkerFleetObservation = z.output<
  typeof workerFleetObservationSchema
>;
const workerFleetPlanContentSchema = z.strictObject({
  version: z.literal(1),
  connectionId: identifierSchema,
  principal: identifierSchema,
  desired: workerFleetDesiredSchema,
  observed: workerFleetObservationSchema,
  preparedAt: z.number().int().positive(),
  expiresAt: z.number().int().positive(),
});
export const workerFleetPlanSchema = workerFleetPlanContentSchema.extend({
  digest: z.string().regex(/^[a-f0-9]{64}$/),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});
export type WorkerFleetPlan = z.output<typeof workerFleetPlanSchema>;
export const workerFleetLifetime = 5 * 60 * 1000;
export const workerFleetOperations = {
  prepare: defineOperation({
    id: 'worker-fleet.prepare',
    family: 'worker-fleet',
    behavior: 'read',
    input: z.strictObject({ desired: workerFleetDesiredSchema }),
    output: workerFleetPlanSchema,
    reference: ({ desired }) => desired.queue,
  }),
  apply: defineOperation({
    id: 'worker-fleet.apply',
    family: 'worker-fleet',
    behavior: 'command',
    input: z.strictObject({
      plan: workerFleetPlanSchema,
      confirm: workerFleetPlanSchema.shape.digest,
    }),
    output: acknowledgementSchema,
    reference: ({ plan }) => plan.desired.queue,
  }),
};
export async function verifyWorkerFleetPlan(
  value: unknown,
): Promise<WorkerFleetPlan> {
  const plan = workerFleetPlanSchema.parse(value);
  const { digest, signature: _signature, ...content } = plan;
  if (digest !== (await checksumArtifact(content)))
    throw new Error('Worker fleet plan digest does not match its contents.');
  return plan;
}

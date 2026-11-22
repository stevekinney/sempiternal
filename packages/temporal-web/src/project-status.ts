import { z } from 'zod';
import { doctorOperation } from './doctor.js';
import { defineOperation } from './operation.js';
import { errorCodeSchema } from './protocol.js';
import { namespaceSchema, workflowExecutionSchema } from './references.js';
import { taskQueueDiagnosisOperation } from './task-queue-diagnosis.js';
import { workflowOperations } from './workflow.js';

const timestamp = z.number().int().nonnegative();
const workflowSummary = workflowOperations.describe.output.pick({
  execution: true,
  status: true,
  workflowType: true,
  startTime: true,
  closeTime: true,
});

function statusObservation<Output extends z.ZodType>(output: Output) {
  return z.discriminatedUnion('state', [
    z.strictObject({
      state: z.literal('observed'),
      observedAt: timestamp,
      data: output,
    }),
    z.strictObject({
      state: z.enum(['unavailable', 'host-configuration-required']),
      observedAt: timestamp,
      code: errorCodeSchema.optional(),
    }),
  ]);
}

/** Sample connection health and explicitly selected Temporal resources within one namespace. */
export const projectStatusOperation = defineOperation({
  id: 'connection.status',
  family: 'connection',
  behavior: 'read',
  input: z
    .strictObject({
      namespace: namespaceSchema,
      queues: z
        .array(taskQueueDiagnosisOperation.input.shape.queue)
        .max(4)
        .default([]),
      executions: z.array(workflowExecutionSchema).max(8).default([]),
    })
    .refine(
      ({ namespace, queues, executions }) =>
        [...queues, ...executions].every(
          (target) => target.namespace === namespace,
        ),
      'All selected resources must belong to the report namespace.',
    ),
  output: z.strictObject({
    namespace: namespaceSchema,
    startedAt: timestamp,
    completedAt: timestamp,
    connection: statusObservation(doctorOperation.output),
    queues: z
      .array(
        z.strictObject({
          queue: taskQueueDiagnosisOperation.input.shape.queue,
          observation: statusObservation(taskQueueDiagnosisOperation.output),
        }),
      )
      .max(4),
    executions: z
      .array(
        z.strictObject({
          execution: workflowExecutionSchema,
          observation: statusObservation(workflowSummary),
        }),
      )
      .max(8),
  }),
  reference: ({ namespace }, { connectionId }) => ({
    kind: 'namespace',
    namespace,
    connectionId,
  }),
});

/** A bounded project status sample with individual receipt times and partial results. */
export type ProjectStatus = z.output<typeof projectStatusOperation.output>;

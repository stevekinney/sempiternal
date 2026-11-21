import { z } from 'zod';
import { temporalFailureSchema } from './failure.js';
import { defineOperation } from './operation.js';
import { workflowExecutionSchema } from './references.js';
import { eventIdSchema, payloadSchema } from './wire.js';

const closedRun = z.strictObject({
  execution: workflowExecutionSchema,
  eventId: eventIdSchema,
});
const nextExecution = workflowExecutionSchema.optional();

/** Wait for a recorded Workflow close event, preserving encoded result payloads. */
export const workflowResultOperation = defineOperation({
  id: 'workflow.result',
  family: 'workflow',
  behavior: 'read',
  input: z.strictObject({
    execution: workflowExecutionSchema,
    followRuns: z.boolean().default(false),
  }),
  output: z.discriminatedUnion('status', [
    closedRun.extend({
      status: z.literal('completed'),
      result: z.array(payloadSchema),
      nextExecution,
    }),
    closedRun.extend({
      status: z.literal('failed'),
      failure: temporalFailureSchema.optional(),
      retryState: z.number().int().optional(),
      nextExecution,
    }),
    closedRun.extend({
      status: z.literal('timed-out'),
      retryState: z.number().int().optional(),
      nextExecution,
    }),
    closedRun.extend({
      status: z.literal('canceled'),
      details: z.array(payloadSchema),
    }),
    closedRun.extend({
      status: z.literal('terminated'),
      reason: z.string().optional(),
      details: z.array(payloadSchema),
    }),
    closedRun.extend({
      status: z.literal('continued-as-new'),
      nextExecution: workflowExecutionSchema,
    }),
  ]),
  reference: ({ execution }) => execution,
});

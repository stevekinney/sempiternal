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
const retryStates = [
  'unspecified',
  'in-progress',
  'non-retryable-failure',
  'timeout',
  'maximum-attempts-reached',
  'retry-policy-not-set',
  'internal-server-error',
  'cancel-requested',
] as const;
const retryStateFields = {
  retryState: z.enum([...retryStates, 'unknown']),
  retryStateCode: z.number().int(),
};

export function inspectWorkflowRetryState(code = 0) {
  return {
    retryState: retryStates[code] ?? ('unknown' as const),
    retryStateCode: code,
  };
}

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
      ...retryStateFields,
      nextExecution,
    }),
    closedRun.extend({
      status: z.literal('timed-out'),
      ...retryStateFields,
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

import { z } from 'zod';
import { defineOperation } from './operation.js';
import { workflowExecutionSchema } from './references.js';
import { payloadSchema, wireRecordSchema } from './wire.js';
import { eventIdSchema } from './wire.js';

const target = { execution: workflowExecutionSchema };
const observation = { observation: wireRecordSchema };

export const workflowMetadataOperation = defineOperation({
  id: 'workflow.metadata',
  family: 'workflow',
  behavior: 'read',
  requiresWorker: true,
  input: z.strictObject(target),
  output: z.strictObject({
    execution: workflowExecutionSchema,
    queryName: z.literal('__temporal_workflow_metadata'),
    state: z.enum(['observed', 'rejected']),
    result: z.array(payloadSchema),
    ...observation,
  }),
  reference: (input) => input.execution,
});

export const workflowStackTraceOperation = defineOperation({
  id: 'workflow.stack-trace',
  family: 'workflow',
  behavior: 'read',
  requiresWorker: true,
  input: z.strictObject({
    ...target,
    mode: z.enum(['standard', 'enhanced']).default('standard'),
  }),
  output: z.strictObject({
    execution: workflowExecutionSchema,
    queryName: z.enum(['__stack_trace', '__enhanced_stack_trace']),
    state: z.enum(['observed', 'rejected']),
    result: z.array(payloadSchema),
    ...observation,
  }),
  reference: (input) => input.execution,
});

const traceNode = z.strictObject({
  execution: workflowExecutionSchema,
  history: z.enum(['complete', 'partial', 'unavailable']),
  inspectedEvents: z.number().int().nonnegative(),
});

export const workflowTraceOperation = defineOperation({
  id: 'workflow.trace',
  family: 'workflow',
  behavior: 'read',
  input: z.strictObject({
    ...target,
    maxRuns: z.number().int().min(1).max(32).default(8),
    maxEventsPerRun: z.number().int().min(1).max(2000).default(500),
  }),
  output: z.strictObject({
    root: workflowExecutionSchema,
    nodes: z.array(traceNode),
    edges: z.array(
      z.strictObject({
        relation: z.enum(['parent-child', 'successor']),
        from: workflowExecutionSchema,
        to: workflowExecutionSchema,
        observedIn: workflowExecutionSchema,
        eventId: eventIdSchema,
      }),
    ),
    partial: z.boolean(),
    limits: z.strictObject({
      maxRuns: z.number().int(),
      maxEventsPerRun: z.number().int(),
    }),
    ...observation,
  }),
  reference: (input) => input.execution,
});

export const workflowObservationOperations = {
  metadata: workflowMetadataOperation,
  stackTrace: workflowStackTraceOperation,
  trace: workflowTraceOperation,
};

import { z } from 'zod';
import { workflowStatusFields } from './execution-information.js';
import { historyEventHeaderSchema } from './history-events.js';
import { defineOperation } from './operation.js';
import { errorCodeSchema } from './protocol.js';
import { workflowExecutionSchema } from './references.js';
import { taskQueueDiagnosisOperation } from './task-queue-diagnosis.js';
import { decimalSchema, eventIdSchema, preciseTimeSchema } from './wire.js';

const timestamp = z.number().int().nonnegative();
const count = z.number().int().nonnegative();
const unavailable = z.strictObject({
  state: z.literal('unavailable'),
  code: errorCodeSchema,
});
const historySample = z.strictObject({
  eventCount: count,
  pages: count,
  lastEventId: eventIdSchema.optional(),
  observedAt: timestamp,
});
const pendingWork = z.strictObject({
  kind: z.enum([
    'workflow-task',
    'activity',
    'timer',
    'child-workflow',
    'nexus',
  ]),
  state: z.string(),
  source: z.enum(['describe', 'history']),
  id: z.string().optional(),
  attempt: count.optional(),
  eventId: eventIdSchema.optional(),
});
const queueStatistics = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('reported'),
    approximateBacklogCount: decimalSchema,
    approximateBacklogAge: preciseTimeSchema.optional(),
  }),
  z.strictObject({ state: z.literal('unreported') }),
  unavailable,
]);

/** Explain one exact Workflow run using bounded, authorized observations. */
export const workflowExplainOperation = defineOperation({
  id: 'workflow.explain',
  family: 'workflow',
  behavior: 'read',
  input: z.strictObject({ execution: workflowExecutionSchema }),
  output: z.strictObject({
    execution: workflowExecutionSchema,
    summary: z.string(),
    workflow: z.strictObject({
      ...workflowStatusFields,
      workflowType: z.string().optional(),
      observedAt: timestamp,
    }),
    history: z.discriminatedUnion('state', [
      historySample.extend({ state: z.literal('complete') }),
      historySample.extend({
        state: z.literal('partial'),
        reason: z.enum(['limit', 'gap', 'read-failed']),
        code: errorCodeSchema.optional(),
      }),
      unavailable,
    ]),
    events: z.array(
      historyEventHeaderSchema.extend({
        type: z.string(),
        failure: z
          .strictObject({
            kind: z.string().optional(),
            timeoutType: z.number().int().optional(),
          })
          .optional(),
      }),
    ),
    blocking: z.discriminatedUnion('state', [
      z.strictObject({
        state: z.literal('observed-pending-work'),
        work: z.array(pendingWork).min(1),
      }),
      z.strictObject({
        state: z.enum(['unknown', 'closed', 'paused']),
        work: z.array(pendingWork).max(0),
      }),
    ]),
    taskQueue: z.discriminatedUnion('state', [
      z.strictObject({
        state: z.literal('observed'),
        name: z.string(),
        diagnosisInput: taskQueueDiagnosisOperation.input.optional(),
        observedAt: timestamp,
        statistics: queueStatistics,
        recentPollers: z.discriminatedUnion('state', [
          z.strictObject({ state: z.literal('reported'), count }),
          unavailable,
        ]),
      }),
      unavailable,
    ]),
  }),
  reference: ({ execution }) => execution,
});

/** An exact-run explanation with event citations and the limits of its observations. */
export type WorkflowExplanation = z.output<
  typeof workflowExplainOperation.output
>;

import { workflowStatusFields } from './execution-information.js';
import { z } from 'zod';
import { visibilityCountSchema } from './visibility.js';
import { versioningOverrideSchema } from './versioning.js';
import { payloadsOutcomeSchema } from './execution-outcome.js';
import {
  historyEventHeaderSchema,
  historyEventSchema,
} from './history-events.js';
import { defineOperation } from './operation.js';
import type { ConnectionContext, ResourceReference } from './references.js';
import { capabilitySchema } from './protocol.js';
import {
  identifierSchema,
  namespaceSchema,
  runIdSchema,
  visibilityCriteriaSchema,
  workflowExecutionSchema,
  workflowSelectorSchema,
} from './references.js';
import {
  base64Schema,
  eventIdSchema,
  messageInputSchema,
  payloadSchema,
  preciseTimeSchema,
  wireRecordSchema,
  wireValueSchema,
} from './wire.js';

export const pageInput = {
  pageSize: z.number().int().min(1).max(1000).optional(),
  cursor: base64Schema.max(131072).optional(),
};
const requestId = { requestId: identifierSchema };
const target = { execution: workflowExecutionSchema };
const historyExportInput = z.strictObject({
  ...target,
  source: z.enum(['history', 'allow-archive']).default('history'),
});
const description = z.strictObject({
  execution: workflowExecutionSchema,
  ...workflowStatusFields,
  workflowType: z.string().optional(),
  startTime: preciseTimeSchema.optional(),
  closeTime: preciseTimeSchema.optional(),
  observation: wireRecordSchema,
});
const workflowDescription = description.extend({
  versioningOverride: versioningOverrideSchema,
});
const workflowSummary = description
  .omit({ observation: true })
  .extend({ observation: wireRecordSchema });
const page = <Item extends z.ZodType>(item: Item) =>
  z.strictObject({ entries: z.array(item), cursor: base64Schema.optional() });
const byNamespace = (
  input: { namespace: string },
  { connectionId }: ConnectionContext,
): ResourceReference => ({
  kind: 'namespace',
  connectionId,
  namespace: input.namespace,
});
const byCriteria = (
  input: { criteria: { namespace: string } },
  context: ConnectionContext,
): ResourceReference => byNamespace(input.criteria, context);
const byExecution = (input: {
  execution: ResourceReference;
}): ResourceReference => input.execution;
const requestCorrelation = (input: { requestId: string }) => ({
  requestId: input.requestId,
});
const updateCorrelation = (input: { updateId: string }) => ({
  updateId: input.updateId,
});
const workflow = 'workflow';
const workflowInvalidations = [
  'workflow.describe',
  'workflow.search',
  'workflow.count',
  'history.page',
];

export const acknowledgementSchema = z.strictObject({
  outcome: z.enum(['accepted', 'completed']),
  correlation: wireRecordSchema.optional(),
  observation: wireRecordSchema,
});
export const workflowStartedSchema = acknowledgementSchema.extend({
  execution: workflowExecutionSchema,
});
const workflowStartResult = workflowStartedSchema.extend({
  disposition: z.enum(['started', 'reused']),
  firstExecutionRunId: runIdSchema.optional(),
});
const workflowUpdateIdentity = z.strictObject({
  execution: workflowExecutionSchema,
  updateId: identifierSchema,
  observation: wireRecordSchema,
});
/** Validate Update identity, lifecycle, and the mutually exclusive completion outcomes. */
export const workflowUpdateSchema = z.discriminatedUnion('stage', [
  workflowUpdateIdentity.extend({ stage: z.enum(['admitted', 'accepted']) }),
  workflowUpdateIdentity.extend({
    stage: z.literal('completed'),
    outcome: payloadsOutcomeSchema,
  }),
  workflowUpdateIdentity.extend({
    stage: z.literal('unknown'),
    stageCode: z
      .number()
      .int()
      .refine((code) => ![1, 2, 3].includes(code)),
    outcome: payloadsOutcomeSchema.optional(),
  }),
]);
export const historyPageSchema = page(historyEventSchema).extend({
  execution: workflowExecutionSchema,
  source: z.enum(['history', 'archival']),
});
export { historyEventSchema } from './history-events.js';
export type { HistoryEvent } from './history-events.js';
export type HistoryPage = z.infer<typeof historyPageSchema>;
export type WorkflowDescription = z.infer<typeof workflowDescription>;

const resetParameters = z.strictObject({
  ...target,
  ...requestId,
  reason: identifierSchema,
  workflowTaskFinishEventId: eventIdSchema,
  reapply: z.enum(['signals', 'none', 'all-eligible']).optional(),
  observedCurrentRunId: runIdSchema.optional(),
});
const updateRequest = {
  updateId: identifierSchema,
  name: identifierSchema,
  arguments: messageInputSchema,
  waitFor: z.enum(['accepted', 'completed']).default('accepted'),
};
const timeouts = {
  executionTimeout: preciseTimeSchema.optional(),
  runTimeout: preciseTimeSchema.optional(),
  taskTimeout: preciseTimeSchema.optional(),
};
const start = z.strictObject({
  namespace: namespaceSchema,
  workflowId: identifierSchema,
  workflowType: identifierSchema,
  taskQueue: identifierSchema,
  ...requestId,
  ...timeouts,
  arguments: messageInputSchema,
  conflictPolicy: z
    .enum(['fail', 'use-existing', 'terminate-existing'])
    .optional(),
  reusePolicy: z
    .enum([
      'allow-duplicate',
      'allow-duplicate-failed-only',
      'reject-duplicate',
    ])
    .optional(),
  cronSchedule: z.string().max(1024).optional(),
  priority: z
    .strictObject({
      priorityKey: z.number().int().positive().optional(),
      fairnessKey: identifierSchema.optional(),
      fairnessWeight: z.number().positive().optional(),
    })
    .optional(),
  searchAttributes: z.record(identifierSchema, wireValueSchema).optional(),
});
const byNewWorkflow = (
  input: { namespace: string; workflowId: string },
  context: ConnectionContext,
): ResourceReference => ({
  kind: 'workflow-chain',
  connectionId: context.connectionId,
  namespace: input.namespace,
  workflowId: input.workflowId,
});

export const workflowOperations = {
  describe: defineOperation({
    id: 'workflow.describe',
    family: workflow,
    behavior: 'read',
    input: z.strictObject({ selector: workflowSelectorSchema }),
    output: workflowDescription,
    reference: (input) => input.selector,
  }),
  search: defineOperation({
    id: 'workflow.search',
    family: workflow,
    behavior: 'read',
    input: z.strictObject({ criteria: visibilityCriteriaSchema, ...pageInput }),
    output: page(workflowSummary),
    reference: byCriteria,
  }),
  count: defineOperation({
    id: 'workflow.count',
    family: workflow,
    behavior: 'read',
    input: z.strictObject({ criteria: visibilityCriteriaSchema }),
    output: visibilityCountSchema,
    reference: byCriteria,
  }),
  history: defineOperation({
    id: 'history.page',
    family: 'history',
    behavior: 'read',
    input: z.strictObject({
      ...target,
      ...pageInput,
      source: z.enum(['history', 'allow-archive']).default('history'),
    }),
    output: historyPageSchema,
    reference: byExecution,
  }),
  reverseHistory: defineOperation({
    id: 'history.reverse-page',
    family: 'history',
    behavior: 'read',
    input: z.strictObject({ ...target, ...pageInput }),
    output: historyPageSchema.extend({
      source: z.literal('history'),
      order: z.literal('newest-first'),
    }),
    reference: byExecution,
  }),
  exportHistory: defineOperation({
    id: 'history.export',
    family: 'history',
    behavior: 'read',
    input: historyExportInput,
    output: z.strictObject({
      version: z.literal(1),
      mode: z.literal('encoded'),
      execution: workflowExecutionSchema,
      source: z.enum(['history', 'archival']).optional(),
      observedAt: z.number().optional(),
      metadata: z.strictObject({
        workflowBundle: identifierSchema,
        dataConverter: identifierSchema,
        sdkVersion: identifierSchema,
      }),
      history: z.strictObject({ events: z.array(wireRecordSchema) }),
    }),
    reference: byExecution,
  }),
  exportDiagnosticHistory: defineOperation({
    id: 'history.export-diagnostic',
    family: 'history',
    behavior: 'read',
    input: historyExportInput,
    output: z.strictObject({
      version: z.literal(1),
      mode: z.literal('redacted-diagnostic'),
      replayable: z.literal(false),
      execution: workflowExecutionSchema,
      source: z.enum(['history', 'archival']),
      observedAt: z.number().optional(),
      manifest: z.strictObject({
        strategy: z.literal('allowlisted-event-metadata'),
        retainedEventFields: z.tuple([
          z.literal('eventId'),
          z.literal('eventType'),
          z.literal('eventTime'),
        ]),
      }),
      timeline: z.array(historyEventHeaderSchema),
    }),
    reference: byExecution,
  }),
  followHistory: defineOperation({
    id: 'history.follow',
    family: 'history',
    behavior: 'observation',
    input: z.strictObject({ ...target, ...pageInput }),
    output: historyPageSchema,
    reference: byExecution,
  }),
  start: defineOperation({
    id: 'workflow.start',
    family: workflow,
    behavior: 'command',
    idempotency: 'request-id',
    input: start,
    output: workflowStartResult,
    reference: byNewWorkflow,
    correlation: requestCorrelation,
    invalidates: workflowInvalidations,
  }),
  signalWithStart: defineOperation({
    id: 'workflow.signal-with-start',
    family: workflow,
    behavior: 'command',
    idempotency: 'request-id',
    input: start.extend({
      signalName: identifierSchema,
      signalArguments: messageInputSchema,
    }),
    output: workflowStartedSchema.extend({
      disposition: z.enum(['started', 'signaled-existing']),
      firstExecutionRunId: runIdSchema.optional(),
    }),
    reference: byNewWorkflow,
    correlation: requestCorrelation,
    invalidates: workflowInvalidations,
  }),
  query: defineOperation({
    id: 'workflow.query',
    family: workflow,
    behavior: 'read',
    input: z.strictObject({
      ...target,
      name: identifierSchema,
      arguments: messageInputSchema,
      rejectWhen: z.enum(['closed', 'not-completed-cleanly']).optional(),
    }),
    output: z.strictObject({
      result: z.array(payloadSchema),
      observation: wireRecordSchema,
    }),
    reference: byExecution,
  }),
  signal: defineOperation({
    id: 'workflow.signal',
    family: workflow,
    behavior: 'command',
    idempotency: 'request-id',
    input: z.strictObject({
      ...target,
      ...requestId,
      name: identifierSchema,
      arguments: messageInputSchema,
    }),
    output: acknowledgementSchema,
    reference: byExecution,
    correlation: requestCorrelation,
    invalidates: workflowInvalidations,
  }),
  update: defineOperation({
    id: 'workflow.update',
    family: workflow,
    behavior: 'command',
    idempotency: 'update-id',
    input: z.strictObject({ ...target, ...updateRequest }),
    output: workflowUpdateSchema,
    reference: byExecution,
    correlation: updateCorrelation,
    invalidates: workflowInvalidations,
  }),
  updateWithStart: defineOperation({
    id: 'workflow.update-with-start',
    family: workflow,
    behavior: 'command',
    idempotency: 'update-id',
    input: start.extend({ update: z.strictObject(updateRequest) }),
    output: z.strictObject({
      start: workflowStartResult,
      update: workflowUpdateSchema,
      observation: wireRecordSchema,
    }),
    reference: byNewWorkflow,
    correlation: (input) => ({
      requestId: input.requestId,
      updateId: input.update.updateId,
    }),
    invalidates: workflowInvalidations,
  }),
  pollUpdate: defineOperation({
    id: 'workflow.poll-update',
    family: workflow,
    behavior: 'observation',
    input: z.strictObject({
      ...target,
      updateId: identifierSchema,
      waitFor: z.enum(['accepted', 'completed']).optional(),
    }),
    output: workflowUpdateSchema,
    reference: byExecution,
    correlation: updateCorrelation,
  }),
  requestCancellation: defineOperation({
    id: 'workflow.request-cancellation',
    family: workflow,
    behavior: 'command',
    idempotency: 'request-id',
    input: z.strictObject({
      ...target,
      ...requestId,
      reason: z.string().max(4096).optional(),
    }),
    output: acknowledgementSchema,
    reference: byExecution,
    correlation: requestCorrelation,
    invalidates: workflowInvalidations,
  }),
  terminate: defineOperation({
    id: 'workflow.terminate',
    family: workflow,
    behavior: 'command',
    input: z.strictObject({
      ...target,
      reason: identifierSchema,
      details: messageInputSchema.optional(),
    }),
    output: acknowledgementSchema,
    reference: byExecution,
    invalidates: workflowInvalidations,
  }),
  reset: defineOperation({
    id: 'workflow.reset',
    family: workflow,
    behavior: 'command',
    idempotency: 'request-id',
    input: resetParameters,
    output: workflowStartedSchema,
    reference: byExecution,
    correlation: requestCorrelation,
    invalidates: workflowInvalidations,
  }),
  prepareReset: defineOperation({
    id: 'workflow.prepare-reset',
    family: workflow,
    behavior: 'read',
    input: resetParameters,
    output: z.strictObject({
      source: workflowExecutionSchema,
      current: workflowExecutionSchema,
      currentStatus: workflowStatusFields.status,
      currentStatusCode: workflowStatusFields.statusCode,
      boundary: historyEventHeaderSchema.required({ eventType: true }),
      input: resetParameters,
      observedAt: z.number(),
      capability: capabilitySchema,
      authorization: z.literal('allowed'),
      guaranteed: z.array(z.string()),
      unknown: z.array(z.string()),
    }),
    reference: byExecution,
  }),
};

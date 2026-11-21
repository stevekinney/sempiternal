import { z } from 'zod';
import { eventIdSchema } from './wire.js';

export const identifierSchema = z.string().min(1).max(2048);
export const namespaceSchema = z.string().min(1).max(255);
export const runIdSchema = z.uuid();
export const connectionContextSchema = z.strictObject({
  connectionId: identifierSchema,
  authorizationKey: identifierSchema,
});
export type ConnectionContext = z.infer<typeof connectionContextSchema>;

const connection = { connectionId: identifierSchema };
const namespace = { ...connection, namespace: namespaceSchema };
const workflow = { ...namespace, workflowId: identifierSchema };
const execution = { ...workflow, runId: runIdSchema };
const deployment = { ...namespace, deployment: identifierSchema };

export const taskTypeSchema = z.enum(['workflow', 'activity', 'nexus']);
export const workflowExecutionSchema = z.strictObject({
  kind: z.literal('workflow-execution'),
  ...execution,
});
export const workflowChainSchema = z.strictObject({
  kind: z.literal('workflow-chain'),
  ...workflow,
});
export const workflowSelectorSchema = z.discriminatedUnion('kind', [
  workflowExecutionSchema,
  workflowChainSchema,
]);
export const taskQueueReferenceSchema = z.strictObject({
  kind: z.literal('task-queue'),
  ...namespace,
  taskQueue: identifierSchema,
  taskType: taskTypeSchema,
});
export const activityExecutionSchema = z.strictObject({
  kind: z.literal('activity-execution'),
  ...namespace,
  activityId: identifierSchema,
  runId: runIdSchema,
});

export const resourceReferenceSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('connection'), ...connection }),
  z.strictObject({ kind: z.literal('namespace'), ...namespace }),
  workflowExecutionSchema,
  workflowChainSchema,
  z.strictObject({
    kind: z.literal('history-event'),
    ...execution,
    eventId: eventIdSchema,
  }),
  taskQueueReferenceSchema,
  z.strictObject({
    kind: z.literal('worker'),
    ...namespace,
    workerInstanceKey: identifierSchema,
  }),
  z.strictObject({ kind: z.literal('deployment'), ...deployment }),
  z.strictObject({
    kind: z.literal('deployment-version'),
    ...deployment,
    buildId: identifierSchema,
  }),
  z.strictObject({
    kind: z.literal('schedule'),
    ...namespace,
    scheduleId: identifierSchema,
  }),
  activityExecutionSchema,
  z.strictObject({
    kind: z.literal('nexus-endpoint'),
    ...connection,
    endpointId: identifierSchema,
  }),
  z.strictObject({
    kind: z.literal('attached-nexus'),
    ...execution,
    scheduledEventId: eventIdSchema,
  }),
  z.strictObject({
    kind: z.literal('standalone-nexus'),
    ...namespace,
    operationId: identifierSchema,
    runId: runIdSchema,
  }),
  z.strictObject({
    kind: z.literal('batch'),
    ...namespace,
    jobId: identifierSchema,
  }),
  z.strictObject({
    kind: z.literal('workflow-rule'),
    ...namespace,
    ruleId: identifierSchema,
  }),
]);

export type ResourceReference = z.infer<typeof resourceReferenceSchema>;
export type WorkflowExecution = z.infer<typeof workflowExecutionSchema>;
export type WorkflowSelector = z.infer<typeof workflowSelectorSchema>;
export type TaskQueueReference = z.infer<typeof taskQueueReferenceSchema>;
export type ResolveResourceLink = (
  reference: ResourceReference,
) => string | URL | undefined;

/** Create a stable key independent of property insertion order or presentation state. */
export function referenceKey(reference: ResourceReference): string {
  return JSON.stringify(
    Object.entries(reference).sort(([left], [right]) =>
      left.localeCompare(right, 'en'),
    ),
  );
}

export const visibilityCriteriaSchema = z.strictObject({
  namespace: namespaceSchema,
  query: z.string().max(65_536),
});
export type VisibilityCriteria = z.infer<typeof visibilityCriteriaSchema>;

export const queryPresetSchema = z.strictObject({
  version: z.literal(1),
  criteria: visibilityCriteriaSchema,
  columns: z
    .array(
      z.enum([
        'workflowId',
        'runId',
        'type',
        'status',
        'startTime',
        'closeTime',
      ]),
    )
    .max(6)
    .optional(),
});
export type QueryPreset = z.infer<typeof queryPresetSchema>;
export type QueryPresetStorage = {
  list(): Promise<readonly QueryPreset[]>;
  save(name: string, preset: QueryPreset): Promise<void>;
  remove(name: string): Promise<void>;
};

/** Serialize a shareable preset after removing keys outside its contract via strict validation. */
export function serializeQueryPreset(preset: QueryPreset) {
  return JSON.stringify(queryPresetSchema.parse(preset));
}

export function parseQueryPreset(serialized: string): QueryPreset {
  return queryPresetSchema.parse(JSON.parse(serialized));
}

/** Select open Workflows with server-reported task problems in this namespace. */
export function taskIssuePreset(namespace: string): QueryPreset {
  return {
    version: 1,
    criteria: {
      namespace: namespaceSchema.parse(namespace),
      query:
        'ExecutionStatus = "Running" AND TemporalReportedProblems IS NOT NULL',
    },
  };
}

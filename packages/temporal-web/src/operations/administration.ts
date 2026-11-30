import {
  batchStateFields,
  batchExecutionSchema,
  clusterInformationSchema,
  healthSchema,
  systemInformationSchema,
  batchSummarySchema,
  namespaceDescriptionSchema,
  workflowRuleSchema,
} from '../administration-information.js';
import { scheduleSummarySchema } from '../schedule-information.js';
import { scheduleDescriptionSchema } from '../schedule-information.js';
import { visibilityCountSchema } from '../visibility.js';
import { z } from 'zod';
import { defineOperation } from '../operation.js';
import {
  searchAttributeTypeSchema,
  searchAttributeTypesSchema,
} from '../visibility.js';
import type { ConnectionContext, ResourceReference } from '../references.js';
import {
  activityExecutionSchema,
  identifierSchema,
  workflowExecutionSchema,
} from '../references.js';
import {
  base64Schema,
  decimalSchema,
  messageInputSchema,
  preciseTimeSchema,
  wireRecordSchema,
} from '../wire.js';
import { pageInput, workflowOperations } from '../workflow.js';
import {
  criteria,
  durationSchema,
  name,
  namespaceInput,
  namespaceReference,
  pagedRead,
  rawCommand,
  observedRead,
  requestId,
} from './shared.js';

const namespace = z.strictObject(namespaceInput);
const connection = (
  _: unknown,
  { connectionId }: ConnectionContext,
): ResourceReference => ({ kind: 'connection', connectionId });
const serverRead = <Output extends z.ZodType>(id: string, output: Output) =>
  observedRead(
    { id, input: z.strictObject({}), reference: connection },
    output,
  );
const schedule = { ...namespaceInput, scheduleId: name };
const overlap = z.enum([
  'skip',
  'buffer-one',
  'buffer-all',
  'cancel-other',
  'terminate-other',
  'allow-all',
]);
const scheduleReference = (
  input: { namespace: string; scheduleId: string },
  { connectionId }: ConnectionContext,
): ResourceReference => ({
  kind: 'schedule',
  connectionId,
  namespace: input.namespace,
  scheduleId: input.scheduleId,
});
const scheduleDefinition = z
  .strictObject({
    cron: z.array(z.string().min(1).max(256)).max(32).optional(),
    intervals: z
      .array(
        z.strictObject({
          every: durationSchema,
          offset: durationSchema.optional(),
        }),
      )
      .max(32)
      .optional(),
    timezone: z.string().min(1).max(128).optional(),
    overlap: overlap.optional(),
    catchupWindow: durationSchema.optional(),
    pauseOnFailure: z.boolean().optional(),
    paused: z.boolean().optional(),
    notes: z.string().max(4096).optional(),
    workflow: z.strictObject({
      workflowId: name,
      workflowType: name,
      taskQueue: name,
      arguments: messageInputSchema,
      executionTimeout: durationSchema.optional(),
    }),
  })
  .refine(
    (item) => Boolean(item.cron?.length || item.intervals?.length),
    'Specify a schedule interval or cron expression.',
  );
const scheduleInvalidations = ['schedule.describe', 'schedule.list'];
const scheduleCommand = { ...schedule, ...requestId };
const backfillWindow = z
  .strictObject({
    start: preciseTimeSchema,
    end: preciseTimeSchema,
    overlap: overlap.optional(),
  })
  .refine(({ start, end }) => {
    const delta =
      (BigInt(end.seconds) - BigInt(start.seconds)) * 1_000_000_000n +
      BigInt(end.nanos - start.nanos);
    return delta > 0n && delta <= 86_400_000_000_000n;
  }, 'Each backfill window must be positive and at most 24 hours.');

export const scheduleOperations = {
  describe: defineOperation({
    id: 'schedule.describe',
    family: 'schedule',
    behavior: 'read',
    output: scheduleDescriptionSchema,
    input: z.strictObject(schedule),
    reference: scheduleReference,
  }),
  matchingTimes: defineOperation({
    id: 'schedule.matching-times',
    family: 'schedule',
    behavior: 'read',
    input: z
      .strictObject({
        ...schedule,
        start: preciseTimeSchema,
        end: preciseTimeSchema,
      })
      .refine(
        ({ start, end }) => {
          const startSeconds = BigInt(start.seconds);
          const endSeconds = BigInt(end.seconds);
          return (
            startSeconds < endSeconds ||
            (startSeconds === endSeconds && start.nanos < end.nanos)
          );
        },
        { message: 'The matching-time range must end after it starts.' },
      ),
    output: z.strictObject({
      times: z.array(preciseTimeSchema),
      observation: wireRecordSchema,
    }),
    reference: scheduleReference,
  }),
  list: pagedRead(
    {
      id: 'schedule.list',
      input: z.strictObject(criteria),
      reference: namespaceReference,
    },
    scheduleSummarySchema,
  ),
  count: defineOperation({
    id: 'schedule.count',
    family: 'schedule',
    behavior: 'read',
    output: visibilityCountSchema,
    input: z.strictObject({ ...namespaceInput, query: criteria.query }),
    reference: namespaceReference,
  }),
  create: rawCommand(
    {
      id: 'schedule.create',
      input: z.strictObject({
        ...scheduleCommand,
        definition: scheduleDefinition,
      }),
      reference: scheduleReference,
    },
    scheduleInvalidations,
    'request-id',
  ),
  update: rawCommand(
    {
      id: 'schedule.update',
      input: z.strictObject({
        ...scheduleCommand,
        definition: scheduleDefinition,
        conflictToken: base64Schema.min(1),
      }),
      reference: scheduleReference,
    },
    scheduleInvalidations,
    'request-id',
  ),
  delete: rawCommand(
    {
      id: 'schedule.delete',
      input: z.strictObject(schedule),
      reference: scheduleReference,
    },
    scheduleInvalidations,
  ),
  patch: rawCommand(
    {
      id: 'schedule.patch',
      input: z.strictObject({
        ...scheduleCommand,
        change: z.discriminatedUnion('type', [
          z.strictObject({ type: z.literal('pause'), note: name }),
          z.strictObject({ type: z.literal('resume'), note: name }),
          z.strictObject({
            type: z.literal('trigger'),
            overlap: overlap.optional(),
          }),
          z.strictObject({
            type: z.literal('backfill'),
            windows: z.array(backfillWindow).min(1).max(3),
          }),
        ]),
      }),
      reference: scheduleReference,
    },
    scheduleInvalidations,
    'request-id',
  ),
};

const job = { ...namespaceInput, jobId: name };
const batchReference = (
  input: { namespace: string; jobId: string },
  { connectionId }: ConnectionContext,
): ResourceReference => ({
  kind: 'batch',
  connectionId,
  namespace: input.namespace,
  jobId: input.jobId,
});
export const batchOperations = {
  list: pagedRead(
    {
      id: 'batch.list',
      input: z.strictObject({ ...namespaceInput, ...pageInput }),
      reference: namespaceReference,
    },
    batchSummarySchema,
  ),
  describe: defineOperation({
    id: 'batch.describe',
    family: 'batch',
    behavior: 'read',
    output: z.strictObject({
      jobId: name,
      ...batchStateFields,
      totalOperationCount: decimalSchema,
      completeOperationCount: decimalSchema,
      failureOperationCount: decimalSchema,
      target: z.discriminatedUnion('type', [
        z.strictObject({ type: z.literal('query'), query: z.string().min(1) }),
        z.strictObject({
          type: z.literal('exact'),
          executions: z.array(batchExecutionSchema).min(1),
        }),
        z.strictObject({ type: z.literal('unreported') }),
      ]),
      observation: wireRecordSchema,
    }),
    input: z.strictObject(job),
    reference: batchReference,
  }),
  stop: rawCommand(
    {
      id: 'batch.stop',
      input: z.strictObject({ ...job, reason: name }),
      reference: batchReference,
    },
    ['batch.describe', 'batch.list'],
  ),
  start: rawCommand(
    {
      id: 'batch.start',
      input: z
        .strictObject({
          ...job,
          reason: name,
          target: z.discriminatedUnion('type', [
            z.strictObject({
              type: z.literal('exact'),
              executions: z.array(workflowExecutionSchema).min(1).max(1000),
            }),
            z.strictObject({
              type: z.literal('query'),
              query: z.string().trim().min(1).max(65_536),
            }),
            z.strictObject({
              type: z.literal('exact-activities'),
              executions: z.array(activityExecutionSchema).min(1).max(1000),
            }),
            z.strictObject({
              type: z.literal('activity-query'),
              query: z.string().trim().min(1).max(65_536),
            }),
          ]),
          action: z.enum(['cancel', 'terminate', 'delete', 'signal']),
          signal: z
            .strictObject({
              name: identifierSchema,
              input: messageInputSchema.optional(),
            })
            .optional(),
          maxOperationsPerSecond: z.number().positive().max(1000),
        })
        .superRefine((value, context) => {
          if (value.action === 'signal' && !value.signal)
            context.addIssue({
              code: 'custom',
              path: ['signal'],
              message: 'A signal batch needs the signal name.',
            });
          if (value.action !== 'signal' && value.signal)
            context.addIssue({
              code: 'custom',
              path: ['signal'],
              message: 'Only a signal batch carries a signal.',
            });
          if (
            value.action === 'signal' &&
            (value.target.type === 'exact-activities' ||
              value.target.type === 'activity-query')
          )
            context.addIssue({
              code: 'custom',
              path: ['action'],
              message: 'A batch signals Workflows, not Standalone Activities.',
            });
        }),
      reference: batchReference,
    },
    [
      'batch.describe',
      'batch.list',
      'workflow.search',
      'standalone-activity.list',
    ],
    'operation-specific',
  ),
};

const rule = { ...namespaceInput, ruleId: name };
const ruleReference = (
  input: { namespace: string; ruleId: string },
  { connectionId }: ConnectionContext,
): ResourceReference => ({ kind: 'workflow-rule', connectionId, ...input });
const ruleInvalidations = ['workflow-rule.describe', 'workflow-rule.list'];
const archivalSetting = z.discriminatedUnion('state', [
  z.strictObject({ state: z.literal('disabled') }),
  z.strictObject({ state: z.literal('enabled'), uri: z.url().max(2048) }),
]);
const archivalSettings = {
  historyArchival: archivalSetting.optional(),
  visibilityArchival: archivalSetting.optional(),
};
export const namespaceOperations = {
  describe: defineOperation({
    id: 'namespace.describe',
    family: 'namespace',
    behavior: 'read',
    output: namespaceDescriptionSchema,
    input: namespace,
    reference: namespaceReference,
  }),
  list: pagedRead(
    {
      id: 'namespace.list',
      input: z.strictObject(pageInput),
      reference: connection,
    },
    namespaceDescriptionSchema,
  ),
  searchAttributeSchema: defineOperation({
    id: 'namespace.search-attributes',
    family: 'namespace',
    behavior: 'read',
    output: z.strictObject({
      systemAttributes: searchAttributeTypesSchema,
      customAttributes: searchAttributeTypesSchema,
      storageSchema: z.record(z.string(), z.string()),
      observation: wireRecordSchema,
    }),
    input: namespace,
    reference: namespaceReference,
  }),
  register: rawCommand(
    {
      id: 'namespace.register',
      input: z.strictObject({
        ...namespaceInput,
        description: z.string().max(4096),
        retention: durationSchema,
        ownerEmail: z.email().optional(),
        ...archivalSettings,
      }),
      reference: namespaceReference,
    },
    ['namespace.list'],
  ),
  update: rawCommand(
    {
      id: 'namespace.update',
      input: z.strictObject({
        ...namespaceInput,
        description: z.string().max(4096),
        ownerEmail: z.email().optional(),
        retention: durationSchema.optional(),
        ...archivalSettings,
      }),
      reference: namespaceReference,
    },
    ['namespace.describe', 'namespace.list'],
  ),
  archivedExecutions: pagedRead(
    {
      id: 'archival.workflow-search',
      input: z.strictObject(criteria),
      reference: namespaceReference,
    },
    workflowOperations.search.output.shape.entries.element,
  ),
  addSearchAttributes: rawCommand(
    {
      id: 'namespace.add-search-attributes',
      input: z.strictObject({
        ...namespaceInput,
        attributes: z.record(name, searchAttributeTypeSchema),
      }),
      reference: namespaceReference,
    },
    ['namespace.search-attributes'],
  ),
  removeSearchAttributes: rawCommand(
    {
      id: 'namespace.remove-search-attributes',
      input: z.strictObject({
        ...namespaceInput,
        attributes: z.array(name).min(1).max(50),
      }),
      reference: namespaceReference,
    },
    ['namespace.search-attributes'],
  ),
  delete: rawCommand(
    {
      id: 'namespace.delete',
      input: z.strictObject({
        ...namespaceInput,
        delay: durationSchema.optional(),
      }),
      reference: namespaceReference,
    },
    ['namespace.list'],
  ),
  rule: defineOperation({
    id: 'workflow-rule.describe',
    family: 'workflow-rule',
    behavior: 'read',
    output: z.strictObject({ rule: workflowRuleSchema }),
    input: z.strictObject(rule),
    reference: ruleReference,
  }),
  listRules: pagedRead(
    {
      id: 'workflow-rule.list',
      input: namespace.extend({ cursor: pageInput.cursor }),
      reference: namespaceReference,
    },
    workflowRuleSchema,
  ),
  createRule: rawCommand(
    {
      id: 'workflow-rule.create',
      input: z.strictObject({
        ...rule,
        description: z.string().max(4096),
        visibilityQuery: z.string().min(1).max(65_536).optional(),
        expiresAt: preciseTimeSchema.optional(),
        activityPredicate: z.string().trim().min(1).max(65_536),
        action: z.literal('pause-activity'),
      }),
      reference: ({ namespace, ruleId }, context) =>
        ruleReference({ namespace, ruleId }, context),
    },
    ruleInvalidations,
  ),
  deleteRule: rawCommand(
    {
      id: 'workflow-rule.delete',
      input: z.strictObject(rule),
      reference: ruleReference,
    },
    ruleInvalidations,
  ),
  triggerRule: rawCommand(
    {
      id: 'workflow-rule.trigger',
      input: z.strictObject({
        execution: workflowExecutionSchema,
        ruleId: name,
      }),
      reference: ({ execution }) => execution,
    },
    ['workflow.describe', 'history.page'],
  ),
  systemInformation: serverRead('server.system-info', systemInformationSchema),
  clusterInformation: serverRead(
    'server.cluster-info',
    clusterInformationSchema,
  ),
  health: serverRead('server.health', healthSchema),
  indexSearchAttributeSchema: serverRead(
    'server.index-search-attributes',
    z.strictObject({
      keys: searchAttributeTypesSchema,
      observation: wireRecordSchema,
    }),
  ),
};

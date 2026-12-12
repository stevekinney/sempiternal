import { appliedActivityOptionsSchema } from '../execution-information.js';
import { activitySummarySchema } from '../execution-information.js';
import { activityInformationSchema } from '../execution-information.js';
import { z } from 'zod';
import { visibilityCountSchema } from '../visibility.js';
import { temporalFailureSchema } from '../failure.js';
import { payloadsOutcomeSchema } from '../execution-outcome.js';
import { defineOperation } from '../operation.js';
import type { ConnectionContext, ResourceReference } from '../references.js';
import { runIdSchema, workflowExecutionSchema } from '../references.js';
import {
  base64Schema,
  payloadSchema,
  messageInputSchema,
  wireRecordSchema,
  wireValueSchema,
} from '../wire.js';
import { acknowledgementSchema } from '../workflow.js';
import {
  criteria,
  durationSchema,
  name,
  namespaceInput,
  namespaceReference,
  pagedRead,
  rawCommand,
  requestId,
} from './shared.js';

const activity = { ...namespaceInput, activityId: name, runId: runIdSchema };
const observedActivity = z.strictObject({
  runId: runIdSchema,
  outcome: payloadsOutcomeSchema.optional(),
  retryState: z.number().int().optional(),
  info: activityInformationSchema,
  input: z.array(payloadSchema).optional(),
  heartbeatDetails: z.array(payloadSchema).optional(),
  lastFailure: temporalFailureSchema.optional(),
  longPollToken: base64Schema.optional(),
  callbacks: z.array(wireRecordSchema),
  propagatedNexusSerializationContext: wireRecordSchema.optional(),
});
const pollIdentity = {
  runId: runIdSchema,
  retryState: z.number().int().optional(),
  propagatedNexusSerializationContext: wireRecordSchema.optional(),
};
const polledResult = z.discriminatedUnion('state', [
  z.strictObject({ ...pollIdentity, state: z.literal('pending') }),
  z.strictObject({
    ...pollIdentity,
    state: z.literal('completed'),
    outcome: payloadsOutcomeSchema,
  }),
]);

const activityReference = (
  input: { namespace: string; activityId: string; runId: string },
  { connectionId }: ConnectionContext,
): ResourceReference => ({
  kind: 'activity-execution',
  connectionId,
  namespace: input.namespace,
  activityId: input.activityId,
  runId: input.runId,
});
const controls = { ...activity, ...requestId, reason: name };
const invalidates = [
  'standalone-activity.describe',
  'standalone-activity.list',
  'standalone-activity.count',
];
const attachedActivity = z.discriminatedUnion('addressing', [
  z.strictObject({
    addressing: z.literal('identity'),
    execution: workflowExecutionSchema,
    activityId: name,
  }),
  z.strictObject({
    addressing: z.literal('token'),
    ...namespaceInput,
    taskToken: base64Schema.min(1).max(131072),
  }),
]);
const attachedReference = (
  input: { target: z.infer<typeof attachedActivity> },
  context: ConnectionContext,
): ResourceReference =>
  input.target.addressing === 'identity'
    ? input.target.execution
    : namespaceReference(input.target, context);

const exactAttachedActivity = z.strictObject({
  execution: workflowExecutionSchema,
  activityId: name,
});
const workflowActivityReference = ({
  execution,
}: z.infer<typeof exactAttachedActivity>) => execution;

const positiveDuration = durationSchema.refine(
  ({ seconds, nanos }) => seconds !== '0' || nanos > 0,
);
const int32 = z.number().int().min(0).max(2_147_483_647);
const retryPolicy = z.strictObject({
  initialInterval: positiveDuration.optional(),
  maximumInterval: positiveDuration.optional(),
  backoffCoefficient: z.number().min(1).optional(),
  maximumAttempts: int32.optional(),
  nonRetryableErrorTypes: z.array(name).max(128).optional(),
});
const priority = z.strictObject({
  priorityKey: int32.optional(),
  fairnessKey: z.string().max(2048).optional(),
  fairnessWeight: z.number().nonnegative().optional(),
});
const optionFields = {
  taskQueue: name.optional(),
  scheduleToCloseTimeout: durationSchema.optional(),
  scheduleToStartTimeout: durationSchema.optional(),
  startToCloseTimeout: durationSchema.optional(),
  heartbeatTimeout: durationSchema.optional(),
  retryPolicy: retryPolicy.optional(),
  priority: priority.optional(),
};
const nonempty = (options: Record<string, unknown>) =>
  Object.values(options).some((value) => value !== undefined);
const optionChange = <Options extends z.ZodType>(options: Options) =>
  z.discriminatedUnion('kind', [
    z.strictObject({ kind: z.literal('restore-original') }),
    z.strictObject({ kind: z.literal('set'), options }),
  ]);

const reset = {
  keepPaused: z.boolean().optional(),
  resetHeartbeat: z.boolean().optional(),
  restoreOriginalOptions: z.boolean().optional(),
  jitter: durationSchema.optional(),
};
const workflowInvalidates = ['workflow.describe', 'history.page'];

export const activityOperations = {
  start: defineOperation({
    id: 'standalone-activity.start',
    family: 'standalone-activity',
    behavior: 'command',
    idempotency: 'request-id',
    input: z
      .strictObject({
        ...namespaceInput,
        ...requestId,
        activityId: name,
        activityType: name,
        taskQueue: name,
        arguments: messageInputSchema,
        startDelay: durationSchema.optional(),
        scheduleToCloseTimeout: durationSchema.optional(),
        startToCloseTimeout: durationSchema.optional(),
        heartbeatTimeout: durationSchema.optional(),
        scheduleToStartTimeout: durationSchema.optional(),
        retryPolicy: retryPolicy.optional(),
        priority: priority.optional(),
        conflictPolicy: z.enum(['fail', 'use-existing']).optional(),
        reusePolicy: z
          .enum([
            'allow-duplicate',
            'allow-duplicate-failed-only',
            'reject-duplicate',
          ])
          .optional(),
      })
      .refine(
        (input) =>
          !!input.scheduleToCloseTimeout || !!input.startToCloseTimeout,
        'An Activity execution timeout is required',
      ),
    output: acknowledgementSchema.extend({
      runId: runIdSchema,
      disposition: z.enum(['started', 'reused']),
    }),
    reference: namespaceReference,
    invalidates,
    correlation: (input) => ({ requestId: input.requestId }),
  }),
  describe: defineOperation({
    id: 'standalone-activity.describe',
    family: 'standalone-activity',
    behavior: 'read',
    input: z.strictObject({
      ...activity,
      includeInput: z.boolean().optional(),
      includeOutcome: z.boolean().optional(),
      longPollToken: base64Schema.min(1).optional(),
      includeHeartbeatDetails: z.boolean().default(true),
      includeLastFailure: z.boolean().default(true),
    }),
    output: observedActivity,
    reference: activityReference,
  }),
  result: defineOperation({
    id: 'standalone-activity.result',
    family: 'standalone-activity',
    behavior: 'observation',
    input: z.strictObject(activity),
    output: polledResult,
    reference: activityReference,
  }),
  list: pagedRead(
    {
      id: 'standalone-activity.list',
      input: z.strictObject(criteria),
      reference: namespaceReference,
    },
    activitySummarySchema,
  ),
  count: defineOperation({
    id: 'standalone-activity.count',
    family: 'standalone-activity',
    behavior: 'read',
    output: visibilityCountSchema,
    input: z.strictObject({ ...namespaceInput, query: criteria.query }),
    reference: namespaceReference,
  }),
  requestCancellation: rawCommand(
    {
      id: 'standalone-activity.cancel',
      input: z.strictObject(controls),
      reference: activityReference,
    },
    invalidates,
    'request-id',
  ),
  terminate: rawCommand(
    {
      id: 'standalone-activity.terminate',
      input: z.strictObject(controls),
      reference: activityReference,
    },
    invalidates,
    'request-id',
  ),
  delete: rawCommand(
    {
      id: 'standalone-activity.delete',
      input: z.strictObject(activity),
      reference: activityReference,
    },
    invalidates,
  ),
  pause: rawCommand(
    {
      id: 'standalone-activity.pause',
      input: z.strictObject(controls),
      reference: activityReference,
    },
    invalidates,
    'request-id',
  ),
  resume: rawCommand(
    {
      id: 'standalone-activity.resume',
      input: z.strictObject({ ...controls, jitter: durationSchema.optional() }),
      reference: activityReference,
    },
    invalidates,
    'request-id',
  ),
  reset: rawCommand(
    {
      id: 'standalone-activity.reset',
      input: z.strictObject({ ...activity, ...requestId, ...reset }),
      reference: activityReference,
    },
    invalidates,
    'request-id',
  ),
  updateOptions: defineOperation({
    id: 'standalone-activity.update-options',
    input: z.strictObject({
      ...activity,
      ...requestId,
      change: optionChange(
        z
          .strictObject({
            ...optionFields,
            startDelay: durationSchema.optional(),
          })
          .refine(nonempty),
      ),
    }),
    reference: activityReference,
    family: 'standalone-activity',
    behavior: 'command',
    idempotency: 'request-id',
    output: acknowledgementSchema.extend({
      appliedOptions: appliedActivityOptionsSchema,
    }),
    invalidates: invalidates,
    correlation: ({ requestId }) => ({ requestId }),
  }),
  pauseAttached: rawCommand(
    {
      id: 'attached-activity.pause',
      input: exactAttachedActivity.extend({ ...requestId, reason: name }),
      reference: workflowActivityReference,
    },
    workflowInvalidates,
    'request-id',
  ),
  resumeAttached: rawCommand(
    {
      id: 'attached-activity.resume',
      input: exactAttachedActivity.extend({
        resetAttempts: z.boolean().optional(),
        resetHeartbeat: z.boolean().optional(),
        jitter: durationSchema.optional(),
      }),
      reference: workflowActivityReference,
    },
    workflowInvalidates,
  ),
  resetAttached: rawCommand(
    {
      id: 'attached-activity.reset',
      input: exactAttachedActivity.extend(reset),
      reference: workflowActivityReference,
    },
    workflowInvalidates,
  ),
  updateAttachedOptions: defineOperation({
    id: 'attached-activity.update-options',
    input: exactAttachedActivity.extend({
      change: optionChange(z.strictObject(optionFields).refine(nonempty)),
    }),
    reference: workflowActivityReference,
    family: 'attached-activity',
    behavior: 'command',
    idempotency: 'none',
    output: acknowledgementSchema.extend({
      appliedOptions: appliedActivityOptionsSchema,
    }),
    invalidates: workflowInvalidates,
  }),
  heartbeatAttached: rawCommand(
    {
      id: 'attached-activity.heartbeat',
      input: z.strictObject({
        target: attachedActivity,
        details: messageInputSchema,
      }),
      reference: attachedReference,
    },
    ['workflow.describe'],
  ),
  completeAttached: rawCommand(
    {
      id: 'attached-activity.complete',
      input: z.strictObject({
        target: attachedActivity,
        result: messageInputSchema,
      }),
      reference: attachedReference,
    },
    ['workflow.describe', 'history.page'],
  ),
  failAttached: rawCommand(
    {
      id: 'attached-activity.fail',
      input: z.strictObject({
        target: attachedActivity,
        failure: z.strictObject({
          message: name,
          type: name,
          nonRetryable: z.boolean().optional(),
          details: z.array(wireValueSchema).max(128).optional(),
        }),
      }),
      reference: attachedReference,
    },
    workflowInvalidates,
  ),
  reportAttachedCancellation: rawCommand(
    {
      id: 'attached-activity.report-cancellation',
      input: z.strictObject({
        target: attachedActivity,
        details: messageInputSchema,
      }),
      reference: attachedReference,
    },
    workflowInvalidates,
  ),
};

import { z } from 'zod';
import { defineOperation } from '../operation.js';
import type { ConnectionContext, ResourceReference } from '../references.js';
import { runIdSchema, workflowExecutionSchema } from '../references.js';
import { base64Schema, messageInputSchema } from '../wire.js';
import { acknowledgementSchema } from '../workflow.js';
import {
  criteria,
  durationSchema,
  name,
  namespaceInput,
  namespaceReference,
  pagedRead,
  rawCommand,
  rawRead,
  requestId,
} from './shared.js';

const activity = { ...namespaceInput, activityId: name, runId: runIdSchema };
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
    output: acknowledgementSchema.extend({ runId: runIdSchema }),
    reference: namespaceReference,
    invalidates,
    correlation: (input) => ({ requestId: input.requestId }),
  }),
  describe: rawRead({
    id: 'standalone-activity.describe',
    input: z.strictObject({
      ...activity,
      includeInput: z.boolean().optional(),
      includeOutcome: z.boolean().optional(),
    }),
    reference: activityReference,
  }),
  result: rawRead({
    id: 'standalone-activity.result',
    input: z.strictObject(activity),
    reference: activityReference,
  }),
  list: pagedRead({
    id: 'standalone-activity.list',
    input: z.strictObject(criteria),
    reference: namespaceReference,
  }),
  count: rawRead({
    id: 'standalone-activity.count',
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
};

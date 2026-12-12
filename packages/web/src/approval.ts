import { z } from 'zod';
import {
  approvalActionBindingSchema,
  approvalDecisionSchema,
  approvalDigestSchema,
  approvalMessages,
  approvalOutcomeSchema,
  approvalProtocolVersion,
  approvalReceiptSchema,
  approvalStateSchema,
  canonicalJson,
} from './approval-protocol.js';
import type { ApprovalActionBinding } from './approval-protocol.js';
import { defineWorkflowMessages } from './message-contracts.js';
import { defineOperation } from './operation.js';
import { identifierSchema, workflowExecutionSchema } from './references.js';
import type { ResourceReference } from './references.js';

export * from './approval-protocol.js';

/** Declare the approval protocol for one Workflow type in an application manifest. */
export function approvalWorkflowMessages(workflowType: string) {
  return defineWorkflowMessages({
    workflowType,
    protocolVersion: approvalProtocolVersion,
    messages: approvalMessages,
  });
}

async function sha256(text: string) {
  const digest = await globalThis.crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(digest), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');
}

/** Digest the exact action an approval authorizes. Compute it where the parameters live. */
export function approvalActionDigest(binding: ApprovalActionBinding) {
  return sha256(canonicalJson(approvalActionBindingSchema.parse(binding)));
}

const commandContentSchema = approvalDecisionSchema.omit({
  commandId: true,
  commandDigest: true,
});
export type ApprovalCommandContent = z.infer<typeof commandContentSchema>;

/** Digest everything a decision command binds, including the stamped reviewer. */
export function approvalCommandDigest(content: ApprovalCommandContent) {
  return sha256(canonicalJson(commandContentSchema.parse(content)));
}

const approval = 'approval';
const byExecution = (input: {
  execution: ResourceReference;
}): ResourceReference => input.execution;

export const approvalDecideInputSchema = z.strictObject({
  execution: workflowExecutionSchema,
  approvalId: approvalDecisionSchema.shape.approvalId,
  revision: approvalDecisionSchema.shape.revision,
  actionDigest: approvalDigestSchema,
  outcome: approvalOutcomeSchema,
  commandId: approvalDecisionSchema.shape.commandId,
  reason: approvalDecisionSchema.shape.reason,
});

const eventTime = z.number().int().nonnegative().optional();
const recordedPrincipal = z
  .strictObject({ type: z.string(), name: z.string() })
  .optional();
export const approvalAuditEntrySchema = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('requested'),
    eventId: z.string(),
    at: eventTime,
    principal: recordedPrincipal,
  }),
  z.strictObject({
    kind: z.literal('decision-accepted'),
    eventId: z.string(),
    at: eventTime,
    updateId: identifierSchema,
    decision: approvalDecisionSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal('decision-completed'),
    eventId: z.string(),
    at: eventTime,
    updateId: identifierSchema.optional(),
    receipt: approvalReceiptSchema.optional(),
    failureType: z.string().optional(),
  }),
  z.strictObject({
    kind: z.literal('cancellation-requested'),
    eventId: z.string(),
    at: eventTime,
    principal: recordedPrincipal,
  }),
  z.strictObject({
    kind: z.literal('closed'),
    eventId: z.string(),
    at: eventTime,
    eventType: z.string(),
  }),
]);
export type ApprovalAuditEntry = z.infer<typeof approvalAuditEntrySchema>;

export const approvalInspectionSchema = z.strictObject({
  execution: workflowExecutionSchema,
  state: z.discriminatedUnion('state', [
    z.strictObject({
      state: z.literal('available'),
      value: approvalStateSchema,
    }),
    z.strictObject({
      state: z.literal('unavailable'),
      code: z.string(),
      message: z.string().optional(),
    }),
  ]),
  audit: z.array(approvalAuditEntrySchema),
  historyComplete: z.boolean(),
});
export type ApprovalInspection = z.infer<typeof approvalInspectionSchema>;

/** Durable approval operations a host installs around the approval Workflow protocol. */
export const approvalOperations = {
  decide: defineOperation({
    id: 'approval.decide',
    family: approval,
    behavior: 'command',
    input: approvalDecideInputSchema,
    output: z.strictObject({
      updateId: identifierSchema,
      receipt: approvalReceiptSchema,
    }),
    reference: byExecution,
    idempotency: 'operation-specific',
    requiresWorker: true,
    invalidates: [
      'approval.inspect',
      'workflow.describe',
      'workflow.search',
      'history.page',
    ],
    correlation: ({ commandId }) => ({ commandId }),
  }),
  inspect: defineOperation({
    id: 'approval.inspect',
    family: approval,
    behavior: 'read',
    input: z.strictObject({ execution: workflowExecutionSchema }),
    output: approvalInspectionSchema,
    reference: byExecution,
  }),
} as const;

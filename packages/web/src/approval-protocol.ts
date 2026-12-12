import { z } from 'zod';

/**
 * The durable approval protocol shared by Workflow code, host operations and interfaces.
 *
 * This module depends only on `zod`, so it is safe to bundle into Workflow code.
 */
export const approvalProtocolVersion = '1';

/** Message names reserved for the approval protocol on any Workflow type. */
export const approvalMessageNames = {
  state: 'sempiternal.approval.state',
  decide: 'sempiternal.approval.decide',
} as const;

/** Stable application failure types raised by the approval protocol. */
export const approvalFailureTypes = {
  invalid: 'InvalidDecision',
  unbound: 'UnboundCommand',
  commandConflict: 'CommandConflict',
  decisionConflict: 'DecisionConflict',
  staleRevision: 'StaleRevision',
  actionMismatch: 'ActionMismatch',
  expired: 'ExpiredDecision',
  canceled: 'ApprovalCanceled',
  /** Reported by the host when the approval's Run has closed. */
  closed: 'ApprovalClosed',
} as const;
export type ApprovalFailureType =
  (typeof approvalFailureTypes)[keyof typeof approvalFailureTypes];

/** A lowercase hexadecimal SHA-256 digest. */
export const approvalDigestSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'Expected a lowercase hexadecimal SHA-256 digest');
const approvalIdSchema = z.string().min(1).max(512);
const commandIdSchema = z
  .string()
  .min(1)
  .max(512)
  .regex(/^[^.]+$/, 'A command ID may not contain a period');
const principalSchema = z.string().min(1).max(1024);
const reasonSchema = z.string().max(2000);
const epochMillisecondsSchema = z.number().int().nonnegative();

export const approvalOutcomeSchema = z.enum(['approved', 'rejected']);

/** The reviewer-facing projection of the action. Raw parameters stay with the operation owner. */
export const approvalActionSchema = z.strictObject({
  operation: z.string().min(1).max(512),
  target: z.string().min(1).max(1024),
  version: z.string().min(1).max(128),
  summary: z.string().max(2000).optional(),
});

/** The exact action an approval authorizes; its digest binds every decision. */
export const approvalActionBindingSchema = approvalActionSchema
  .omit({ summary: true })
  .extend({ parameters: z.unknown() });

/** One revision of an approval request, owned by the Workflow that requests approval. */
export const approvalRequestSchema = z.strictObject({
  approvalId: approvalIdSchema,
  revision: z.number().int().positive(),
  actionDigest: approvalDigestSchema,
  action: approvalActionSchema,
  requestedBy: principalSchema.optional(),
  expiresAt: epochMillisecondsSchema,
});

/** The decision command a trusted host sends as the single Update argument. */
export const approvalDecisionSchema = z.strictObject({
  approvalId: approvalIdSchema,
  revision: z.number().int().positive(),
  actionDigest: approvalDigestSchema,
  outcome: approvalOutcomeSchema,
  commandId: commandIdSchema,
  commandDigest: approvalDigestSchema,
  reviewer: principalSchema,
  reason: reasonSchema.optional(),
});

/** The durable record of the decision that settled a revision. */
export const approvalReceiptSchema = approvalDecisionSchema.extend({
  decidedAt: epochMillisecondsSchema,
});

export const approvalStatusSchema = z.enum([
  'open',
  'decided',
  'expired',
  'canceled',
]);

/** The Query answer that reports the request, its status and any decision. */
export const approvalStateSchema = approvalRequestSchema.extend({
  protocolVersion: z.literal(approvalProtocolVersion),
  status: approvalStatusSchema,
  decision: approvalReceiptSchema.optional(),
  closedAt: epochMillisecondsSchema.optional(),
  cancellationReason: reasonSchema.optional(),
});

export type ApprovalAction = z.infer<typeof approvalActionSchema>;
export type ApprovalActionBinding = z.infer<typeof approvalActionBindingSchema>;
export type ApprovalRequest = z.infer<typeof approvalRequestSchema>;
export type ApprovalDecision = z.infer<typeof approvalDecisionSchema>;
export type ApprovalReceipt = z.infer<typeof approvalReceiptSchema>;
export type ApprovalState = z.infer<typeof approvalStateSchema>;
export type ApprovalStatus = z.infer<typeof approvalStatusSchema>;

/** Message schemas, in the shape `defineWorkflowMessages` accepts. */
export const approvalMessages = {
  state: {
    kind: 'query',
    name: approvalMessageNames.state,
    description:
      'Read the approval request, its status and the recorded decision.',
    input: z.tuple([]),
    output: approvalStateSchema,
  },
  decide: {
    kind: 'update',
    name: approvalMessageNames.decide,
    description:
      'Record one decision for the exact approval revision and action digest.',
    input: z.tuple([approvalDecisionSchema]),
    output: approvalReceiptSchema,
  },
} as const;

/** The Update ID that binds a command ID to the digest of its content. */
export function approvalUpdateId(commandId: string, commandDigest: string) {
  return `${commandId}.${commandDigest}`;
}

/** The command ID an approval Update ID was derived from, if it has that shape. */
export function approvalCommandId(updateId: string) {
  const separator = updateId.lastIndexOf('.');
  if (separator < 1) return undefined;
  const digest = updateId.slice(separator + 1);
  return approvalDigestSchema.safeParse(digest).success
    ? { commandId: updateId.slice(0, separator), commandDigest: digest }
    : undefined;
}

/**
 * Serialize JSON-compatible data with object keys in code-unit order.
 *
 * Rejects values that JSON cannot represent exactly, so two equal inputs always share a digest.
 */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === 'boolean')
    return JSON.stringify(value);
  if (typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isFinite(value))
      throw new TypeError(
        'Canonical JSON cannot represent a non-finite number',
      );
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    // Read every index: `map` skips holes, which would let `Array(1)` and `[]` share a digest.
    const members: string[] = [];
    for (let index = 0; index < value.length; index++) {
      if (!Object.hasOwn(value, index))
        throw new TypeError('Canonical JSON cannot represent a sparse array');
      members.push(canonicalJson(value[index]));
    }
    return `[${members.join(',')}]`;
  }
  if (typeof value === 'object') {
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null)
      throw new TypeError('Canonical JSON accepts only plain objects');
    const entries = Object.entries(value)
      .filter(([, member]) => member !== undefined)
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0));
    return `{${entries
      .map(([key, member]) => `${JSON.stringify(key)}:${canonicalJson(member)}`)
      .join(',')}}`;
  }
  throw new TypeError(`Canonical JSON cannot represent a ${typeof value}`);
}

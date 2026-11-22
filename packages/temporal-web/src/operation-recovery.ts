import { z } from 'zod';
import { defineOperation } from './operation.js';
import {
  identifierSchema,
  namespaceSchema,
  runIdSchema,
  workflowExecutionSchema,
} from './references.js';
import type { ConnectionContext } from './references.js';
import { batchOperations } from './operations/administration.js';
import { workflowOperations } from './workflow.js';

const requestId = identifierSchema;
const exactRun = { execution: workflowExecutionSchema };
const batch = { namespace: namespaceSchema, jobId: identifierSchema };
const receiptId = z.string().regex(/^[0-9a-f]{64}$/);
const byNamespace = (
  { namespace }: { namespace: string },
  { connectionId }: ConnectionContext,
) => ({ kind: 'namespace' as const, connectionId, namespace });

/** Public summary of a locally persisted Workflow start receipt. */
export const storedStartReceiptSchema = z.strictObject({
  operationId: receiptId,
  requestId,
  workflowId: identifierSchema,
  namespace: namespaceSchema,
  acceptance: z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('unconfirmed') }),
    z.strictObject({
      state: z.literal('accepted'),
      runId: runIdSchema,
      evidence: z.literal('local-receipt'),
    }),
  ]),
});
export type StoredStartReceipt = z.infer<typeof storedStartReceiptSchema>;

/** Inspect persisted start receipts when a trusted host enables its receipt directory. */
export const storedReceiptOperations = {
  get: defineOperation({
    id: 'receipt.get',
    family: 'receipt',
    behavior: 'read',
    input: z.strictObject({
      namespace: namespaceSchema,
      operationId: receiptId,
    }),
    output: storedStartReceiptSchema,
    reference: byNamespace,
  }),
  list: defineOperation({
    id: 'receipt.list',
    family: 'receipt',
    behavior: 'read',
    input: z.strictObject({
      namespace: namespaceSchema,
      after: receiptId.optional(),
      limit: z.number().int().min(1).max(100).default(25),
    }),
    output: z.strictObject({
      receipts: z.array(storedStartReceiptSchema),
      cursor: receiptId.optional(),
    }),
    reference: byNamespace,
  }),
};

/** The operation-specific Temporal identities a caller can retain after an ambiguous write. */
export const recoveryReceiptSchema = z.discriminatedUnion('operation', [
  z.strictObject({
    operation: z.literal('workflow.start'),
    namespace: namespaceSchema,
    workflowId: identifierSchema,
    requestId,
    execution: workflowExecutionSchema.optional(),
  }),
  z.strictObject({
    operation: z.literal('workflow.update'),
    ...exactRun,
    updateId: identifierSchema,
  }),
  z.strictObject({ operation: z.literal('batch.start'), ...batch }),
  z.strictObject({ operation: z.literal('batch.stop'), ...batch }),
  z.strictObject({
    operation: z.literal('workflow.request-cancellation'),
    ...exactRun,
    requestId,
  }),
  z.strictObject({ operation: z.literal('workflow.terminate'), ...exactRun }),
]);
export type RecoveryReceipt = z.infer<typeof recoveryReceiptSchema>;

/** Read operation-specific evidence without resubmitting the original mutation. */
export const reconcileReceiptOperation = defineOperation({
  id: 'receipt.reconcile',
  family: 'receipt',
  behavior: 'read',
  input: z.strictObject({ receipt: recoveryReceiptSchema }),
  output: z.discriminatedUnion('state', [
    z.strictObject({
      state: z.literal('unresolved'),
      reason: z.enum(['missing-run-id', 'not-found']),
    }),
    z.strictObject({
      state: z.literal('observed-run'),
      workflow: workflowOperations.describe.output,
    }),
    z.strictObject({
      state: z.literal('observed-update'),
      update: workflowOperations.pollUpdate.output,
    }),
    z.strictObject({
      state: z.literal('observed-batch'),
      batch: batchOperations.describe.output,
    }),
  ]),
  reference: ({ receipt }, scope) =>
    receipt.operation === 'workflow.start'
      ? {
          kind: 'workflow-chain',
          connectionId: scope.connectionId,
          namespace: receipt.namespace,
          workflowId: receipt.workflowId,
        }
      : 'execution' in receipt
        ? receipt.execution
        : batchOperations.describe.reference(receipt, scope),
});

/** Read local preparation or acceptance evidence for an exact Update or batch write. */
export const inspectWriteReceiptOperation = defineOperation({
  id: 'receipt.inspect-write',
  family: 'receipt',
  behavior: 'read',
  input: z.strictObject({
    receipt: z.discriminatedUnion('operation', [
      z.strictObject({
        operation: z.literal('workflow.update'),
        ...exactRun,
        updateId: identifierSchema,
      }),
      z.strictObject({ operation: z.literal('batch.start'), ...batch }),
      z.strictObject({ operation: z.literal('batch.stop'), ...batch }),
    ]),
  }),
  output: z.discriminatedUnion('state', [
    z.strictObject({ state: z.literal('not-found') }),
    z.strictObject({
      state: z.enum(['prepared', 'accepted']),
      observedAt: z.number().int().nonnegative(),
      evidence: z.literal('local-receipt'),
    }),
  ]),
  reference: ({ receipt }, scope) =>
    'execution' in receipt
      ? receipt.execution
      : batchOperations.describe.reference(receipt, scope),
});

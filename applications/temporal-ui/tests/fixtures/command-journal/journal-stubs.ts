import type { Page } from '@playwright/test';
import type { StubHandlers } from '../../support/gateway-stub.ts';
import { namespaceListHandler } from '../../support/gateway-stub.ts';

export const connectionId = 'local';
export const unconfirmedWorkflowId = 'order-ord-064';
export const acceptedWorkflowId = 'order-ord-063';
export const acceptedRunId = '01a1f6d2-91ab-4c4e-8d20-5b7e13f9c0a2';
const updateRunId = '9d1c27aa-6e1b-4d0a-9a6f-0c1d3b0e4a4c';
const terminatedRunId = 'c3a4d5e6-1f2a-4b3c-8d4e-5f6a7b8c9d0e';

const execution = (workflowId: string, runId: string) => ({
  kind: 'workflow-execution' as const,
  connectionId,
  namespace: 'default',
  workflowId,
  runId,
});

export const startReceipts = [
  {
    operationId: 'e'.repeat(64),
    requestId: 'request-064',
    workflowId: unconfirmedWorkflowId,
    namespace: 'default',
    acceptance: { state: 'unconfirmed' },
  },
  {
    operationId: 'f'.repeat(64),
    requestId: 'request-063',
    workflowId: acceptedWorkflowId,
    namespace: 'default',
    acceptance: {
      state: 'accepted',
      runId: acceptedRunId,
      evidence: 'local-receipt',
    },
  },
];

const tabError = (
  code: string,
  outcome: string,
  retry: string,
  message: string,
) => ({
  code,
  outcome,
  retry,
  message,
});

/** Commands this tab sent, as the sessionStorage history a page reload keeps. */
export const tabCommands = [
  {
    id: 'update-amend-9',
    at: Date.UTC(2026, 10, 20, 21, 45, 12),
    connectionId,
    namespace: 'default',
    operation: 'workflow.update',
    title: 'Update amend(9) on contract-1',
    status: 'success',
    receipt: {
      operation: 'workflow.update',
      updateId: 'amend-9',
      execution: execution('contract-1', updateRunId),
    },
  },
  {
    id: 'batch-start',
    at: Date.UTC(2026, 10, 20, 21, 44, 30),
    connectionId,
    namespace: 'default',
    operation: 'batch.start',
    title: 'Start batch terminate-stuck-approvals',
    status: 'success',
    receipt: {
      operation: 'batch.start',
      namespace: 'default',
      jobId: 'terminate-stuck-approvals',
    },
  },
  {
    id: 'signal-approve',
    at: Date.UTC(2026, 10, 20, 21, 42, 10),
    connectionId,
    namespace: 'default',
    operation: 'workflow.signal',
    title: 'Signal approve to order-ord-061',
    status: 'success',
  },
  {
    id: 'update-amend-15',
    at: Date.UTC(2026, 10, 20, 21, 40, 2),
    connectionId,
    namespace: 'default',
    operation: 'workflow.update',
    title: 'Update amend(15) on contract-1',
    status: 'error',
    error: tabError(
      'INVALID_INPUT',
      'rejected',
      'do-not-retry',
      'The validator refused it: amount exceeds limit.',
    ),
    receipt: {
      operation: 'workflow.update',
      updateId: 'amend-15',
      execution: execution('contract-1', updateRunId),
    },
  },
  {
    id: 'terminate-047',
    at: Date.UTC(2026, 10, 20, 21, 31, 44),
    connectionId,
    namespace: 'default',
    operation: 'workflow.terminate',
    title: 'Terminate order-ord-047',
    status: 'error',
    error: tabError(
      'UNKNOWN_OUTCOME',
      'unknown',
      'reconcile-first',
      'The request timed out.',
    ),
    receipt: {
      operation: 'workflow.terminate',
      execution: execution('order-ord-047', terminatedRunId),
    },
  },
];

const supported = {
  operation: 'receipt.list',
  installation: 'installed',
  authorization: 'allowed',
  dispatch: 'direct',
  capability: { state: 'supported', maturity: 'stable' },
};

export type JournalStubOptions = {
  /** Whether the host keeps receipts. */
  installed?: boolean;
  receipts?: typeof startReceipts;
  namespaces?: string[];
  reconcile?: StubHandlers[string];
  inspect?: StubHandlers[string];
  list?: StubHandlers[string];
};

const describeTerminated = {
  execution: execution('order-ord-047', terminatedRunId),
  status: 'terminated',
  statusCode: 5,
  workflowType: 'order',
  observation: {},
  versioningOverride: { type: 'none' },
};

export const defaultReconcile: StubHandlers[string] = (input) => {
  const { receipt } = input as { receipt: { operation: string } };
  if (receipt.operation === 'workflow.start')
    return { data: { state: 'unresolved', reason: 'missing-run-id' } };
  if (receipt.operation === 'workflow.terminate')
    return { data: { state: 'observed-run', workflow: describeTerminated } };
  return { data: { state: 'unresolved', reason: 'not-found' } };
};

/** The gateway answers the journal reads: namespaces, capabilities, receipts, reconcile and inspect. */
export function journalHandlers(
  options: JournalStubOptions = {},
): StubHandlers {
  const installed = options.installed ?? true;
  return {
    ...namespaceListHandler(options.namespaces ?? ['default']),
    'connection.capabilities': () => ({
      data: {
        observedAt: Date.UTC(2026, 10, 20, 21, 50),
        checks: [
          installed
            ? supported
            : {
                operation: 'receipt.list',
                installation: 'host-configuration-required',
                authorization: 'not-applicable',
              },
        ],
      },
    }),
    'receipt.list':
      options.list ??
      (() => ({
        data: { receipts: options.receipts ?? startReceipts },
      })),
    'receipt.reconcile': options.reconcile ?? defaultReconcile,
    'receipt.inspect-write':
      options.inspect ??
      (() => ({
        data: {
          state: 'accepted',
          observedAt: Date.UTC(2026, 10, 20, 21, 45, 13),
          evidence: 'local-receipt',
        },
      })),
  };
}

/** Puts commands in this tab's history before any page script runs, so a reload keeps them. */
export async function seedTabCommands(
  page: Page,
  commands: readonly unknown[] = tabCommands,
): Promise<void> {
  await page.addInitScript((serialized) => {
    if (sessionStorage.getItem('temporal-ui:command-history') === null)
      sessionStorage.setItem('temporal-ui:command-history', serialized);
  }, JSON.stringify(commands));
}

export const journalPath = `/connections/${connectionId}/command-journal`;

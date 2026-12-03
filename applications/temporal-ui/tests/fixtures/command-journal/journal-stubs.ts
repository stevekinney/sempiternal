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
    title: 'Update amend(9) on contract-mwocu55m',
    status: 'success',
    receipt: {
      operation: 'workflow.update',
      updateId: 'amend-9',
      execution: execution('contract-mwocu55m', updateRunId),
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
    title: 'Update amend(15) on contract-mwocu55m',
    status: 'error',
    error: tabError(
      'INVALID_INPUT',
      'rejected',
      'do-not-retry',
      'amount exceeds limit.',
    ),
    receipt: {
      operation: 'workflow.update',
      updateId: 'amend-15',
      execution: execution('contract-mwocu55m', updateRunId),
    },
  },
  {
    id: 'terminate-047',
    at: Date.UTC(2026, 10, 20, 21, 31, 44),
    connectionId,
    namespace: 'default',
    operation: 'workflow.terminate',
    title: 'Terminate order-mwocumce-ord-047',
    status: 'error',
    error: tabError(
      'UNKNOWN_OUTCOME',
      'unknown',
      'reconcile-first',
      'the request timed out.',
    ),
    receipt: {
      operation: 'workflow.terminate',
      execution: execution('order-mwocumce-ord-047', terminatedRunId),
    },
  },
  {
    id: 'batch-stop',
    at: Date.UTC(2026, 10, 20, 21, 45, 50),
    connectionId,
    namespace: 'default',
    operation: 'batch.stop',
    title: 'Stop batch signal-reprice',
    status: 'error',
    error: tabError(
      'UNKNOWN_OUTCOME',
      'unknown',
      'reconcile-first',
      'the request timed out.',
    ),
    receipt: {
      operation: 'batch.stop',
      namespace: 'default',
      jobId: 'signal-reprice',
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
  /** Replaces the namespace listing, such as with a refusal. */
  namespaceList?: StubHandlers[string];
};

const describeTerminated = {
  execution: execution('order-mwocumce-ord-047', terminatedRunId),
  status: 'terminated',
  statusCode: 5,
  workflowType: 'order',
  observation: {},
  versioningOverride: { type: 'none' },
};

const describeRunning = {
  ...describeTerminated,
  execution: execution(acceptedWorkflowId, acceptedRunId),
  status: 'running',
  statusCode: 1,
};

/** What Temporal shows for each receipt: an open run, a closed run, an update, a batch, or nothing. */
export const defaultReconcile: StubHandlers[string] = (input) => {
  const { receipt } = input as {
    receipt: { operation: string; updateId?: string };
  };
  if (receipt.operation === 'workflow.start') {
    const { execution: run } = receipt as { execution?: unknown };
    return run === undefined
      ? { data: { state: 'unresolved', reason: 'missing-run-id' } }
      : { data: { state: 'observed-run', workflow: describeRunning } };
  }
  if (receipt.operation === 'workflow.terminate')
    return { data: { state: 'observed-run', workflow: describeTerminated } };
  if (receipt.operation === 'workflow.update' && receipt.updateId === 'amend-9')
    return {
      data: {
        state: 'observed-update',
        update: {
          stage: 'accepted',
          updateId: 'amend-9',
          execution: execution('contract-mwocu55m', updateRunId),
          observation: {},
        },
      },
    };
  if (receipt.operation === 'batch.stop')
    return {
      data: {
        state: 'observed-batch',
        batch: {
          jobId: 'signal-reprice',
          state: 'completed',
          stateCode: 2,
          totalOperationCount: '1204',
          completeOperationCount: '1204',
          failureOperationCount: '0',
          target: { type: 'unreported' },
          observation: {},
        },
      },
    };
  if (receipt.operation === 'batch.start')
    return {
      data: {
        state: 'observed-batch',
        batch: {
          jobId: 'terminate-stuck-approvals',
          state: 'running',
          stateCode: 1,
          totalOperationCount: '60',
          completeOperationCount: '40',
          failureOperationCount: '1',
          target: { type: 'unreported' },
          observation: {},
        },
      },
    };
  return { data: { state: 'unresolved', reason: 'not-found' } };
};

/** The gateway answers the journal reads: namespaces, capabilities, receipts, reconcile and inspect. */
export function journalHandlers(
  options: JournalStubOptions = {},
): StubHandlers {
  const installed = options.installed ?? true;
  return {
    ...namespaceListHandler(options.namespaces ?? ['default']),
    ...(options.namespaceList === undefined
      ? {}
      : { 'namespace.list': options.namespaceList }),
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
      ((input) => {
        const { receipt } = input as {
          receipt: { updateId?: string; operation?: string };
        };
        // A stop that timed out was journaled before it was sent and never marked accepted.
        if (receipt.operation === 'batch.stop')
          return {
            data: {
              state: 'prepared',
              observedAt: Date.UTC(2026, 10, 20, 21, 45, 50),
              evidence: 'local-receipt',
            },
          };
        // A rejected update is refused before it is sent, so the host holds no receipt for it.
        if (receipt.updateId === 'amend-15')
          return { data: { state: 'not-found' } };
        return {
          data: {
            state: 'accepted',
            observedAt: Date.UTC(2026, 10, 20, 21, 45, 13),
            evidence: 'local-receipt',
          },
        };
      }),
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

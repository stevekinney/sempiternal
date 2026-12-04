import { describe, expect, test } from 'vitest';
import {
  describeReconciliation,
  entryFromStartReceipt,
  entryFromTabCommand,
  matchesFilter,
  orderEntries,
  receiptStoreMissing,
  statusWord,
  timeLabels,
} from '../../../src/pages/command-journal/journal-model.js';
import type { TabCommand } from '../../../src/resources/tab-command-history.svelte.js';

const runId = '01a1f6d2-91ab-4c4e-8d20-5b7e13f9c0a2';
const start = (acceptance: object) => ({
  operationId: 'a'.repeat(64),
  requestId: 'request-1',
  workflowId: 'order-ord-064',
  namespace: 'default',
  acceptance: acceptance as never,
});
const command = (overrides: Partial<TabCommand>): TabCommand => ({
  id: 'c1',
  at: 1_000,
  connectionId: 'local',
  operation: 'workflow.terminate',
  title: 'Terminate order-1',
  status: 'success',
  ...overrides,
});
const error = (code: string, outcome: string, retry = 'do-not-retry') => ({
  code,
  outcome,
  retry,
  message: 'The request timed out.',
});

describe('host start receipts', () => {
  test('an unconfirmed start is unconfirmed and links the workflow, not a run', () => {
    const entry = entryFromStartReceipt(
      start({ state: 'unconfirmed' }),
      'local',
    );
    expect(entry.state).toBe('Unconfirmed');
    expect(entry.hostReceipt).toEqual({ runRecorded: false });
    expect(entry.targets.map((target) => target.label)).toEqual([
      'Namespace',
      'Workflow',
    ]);
    expect(entry.reconcile).toEqual({
      operation: 'workflow.start',
      namespace: 'default',
      workflowId: 'order-ord-064',
      requestId: 'request-1',
    });
    expect(entry.detail).not.toMatch(/\bdone\b|\bcompleted\b/i);
  });

  test('an accepted start records its run and reconciles against that exact run', () => {
    const entry = entryFromStartReceipt(
      start({ state: 'accepted', runId, evidence: 'local-receipt' }),
      'local',
    );
    expect(entry.state).toBe('Accepted');
    expect(entry.targets.at(-1)?.link).toMatchObject({
      page: 'run-now',
      runId,
    });
    expect(entry.reconcile).toMatchObject({
      execution: { runId, connectionId: 'local', namespace: 'default' },
    });
  });
});

describe('tab commands', () => {
  test('state follows the outcome, and a success is not yet observed', () => {
    expect(entryFromTabCommand(command({})).state).toBe('Not yet observed');
    expect(entryFromTabCommand(command({ status: 'pending' })).state).toBe(
      'Started',
    );
    expect(
      entryFromTabCommand(
        command({
          status: 'error',
          error: error('UNKNOWN_OUTCOME', 'unknown', 'reconcile-first'),
        }),
      ).state,
    ).toBe('Unknown');
    expect(
      entryFromTabCommand(
        command({ status: 'error', error: error('INVALID_INPUT', 'rejected') }),
      ).state,
    ).toBe('Rejected');
    expect(
      entryFromTabCommand(
        command({ status: 'error', error: error('INTERNAL', 'accepted') }),
      ).state,
    ).toBe('Failed');
  });

  test('an unknown outcome says to check before retrying', () => {
    const entry = entryFromTabCommand(
      command({
        status: 'error',
        error: error('UNKNOWN_OUTCOME', 'unknown', 'reconcile-first'),
      }),
    );
    expect(entry.detail).toMatch(/Check what Temporal shows before retrying/);
  });

  test('an update has a write identity and an exact-run target', () => {
    const entry = entryFromTabCommand(
      command({
        operation: 'workflow.update',
        receipt: {
          operation: 'workflow.update',
          updateId: 'amend-9',
          execution: {
            kind: 'workflow-execution',
            connectionId: 'local',
            namespace: 'default',
            workflowId: 'contract-1',
            runId,
          },
        },
      }),
    );
    expect(entry.write?.identity.map((part) => part.term)).toEqual([
      'Exact Run',
      'Update ID',
    ]);
    expect(entry.targets[0]?.label).toBe('Run');
    expect(entry.namespace).toBe('default');
  });

  test('a rejected update names the validator and a terminate that may have landed shows the status badge', () => {
    const rejected = entryFromTabCommand(
      command({
        operation: 'workflow.update',
        status: 'error',
        error: { ...error('INVALID_INPUT', 'rejected'), message: 'too big' },
      }),
    );
    expect(rejected.detail).toBe(
      'Rejected by the workflow\'s validator: "too big". A rejected write leaves no receipt and no event; only this app records it.',
    );
    const stopped = entryFromTabCommand(
      command({
        operation: 'workflow.update',
        status: 'error',
        error: { ...error('INVALID_INPUT', 'rejected'), message: 'too big.' },
      }),
    );
    // A message that ends in a full stop must not double it after the closing quote.
    expect(stopped.detail).toContain('"too big". A rejected');
    expect(stopped.detail).not.toContain('..');
    expect(stopped.detail).not.toContain('."');
    const unknown = entryFromTabCommand(
      command({
        status: 'error',
        error: error('UNKNOWN_OUTCOME', 'unknown', 'reconcile-first'),
      }),
    );
    expect(unknown.detailSegments).toContainEqual({ status: 'Terminated' });
  });

  test('a run target names the workflow alone and the link keeps the exact run', () => {
    const entry = entryFromTabCommand(
      command({
        receipt: {
          operation: 'workflow.terminate',
          execution: {
            kind: 'workflow-execution',
            connectionId: 'local',
            namespace: 'default',
            workflowId: 'order-1',
            runId,
          },
        },
      }),
    );
    expect(entry.targets[0]).toMatchObject({
      code: 'order-1',
      link: { runId },
    });
  });

  test('a command without an identity has nothing to reconcile', () => {
    expect(
      entryFromTabCommand(command({ operation: 'workflow.signal' })).reconcile,
    ).toBeUndefined();
  });
});

describe('filters and order', () => {
  const entries = [
    entryFromTabCommand(command({ id: 'a', at: 1 })),
    entryFromTabCommand(
      command({
        id: 'b',
        at: 3,
        status: 'error',
        error: error('INVALID_INPUT', 'rejected'),
      }),
    ),
    entryFromTabCommand(
      command({
        id: 'c',
        at: 2,
        status: 'error',
        error: error('UNKNOWN_OUTCOME', 'unknown'),
      }),
    ),
    entryFromStartReceipt(start({ state: 'unconfirmed' }), 'local'),
    entryFromStartReceipt(
      start({ state: 'accepted', runId, evidence: 'local-receipt' }),
      'local',
    ),
  ];
  test('each filter selects a different set', () => {
    const states = (filter: 'all' | 'open' | 'rejected') =>
      entries
        .filter((entry) => matchesFilter(entry, filter))
        .map((entry) => entry.state);
    expect(states('all')).toHaveLength(5);
    expect(states('open')).toEqual([
      'Not yet observed',
      'Unknown',
      'Unconfirmed',
    ]);
    expect(states('rejected')).toEqual(['Rejected']);
  });

  test('dated entries come newest first, then undated ones in host order', () => {
    expect(orderEntries(entries).map((entry) => entry.id.slice(0, 8))).toEqual([
      'tab:b',
      'tab:c',
      'tab:a',
      'receipt:',
      'receipt:',
    ]);
    expect(timeLabels(entries[3]!)).toEqual({
      datetime: '',
      timestamp: 'Time not recorded',
    });
  });
});

describe('reconciliation copy', () => {
  const startReceipt = {
    operation: 'workflow.start' as const,
    namespace: 'default',
    workflowId: 'order-ord-064',
    requestId: 'r',
  };
  test('a start with no run ID is unresolved and leads to Executions', () => {
    const view = describeReconciliation(
      { state: 'unresolved', reason: 'missing-run-id' },
      startReceipt,
    );
    expect(view.title).toBe('Unresolved: no run ID');
    expect(view.link).toMatchObject({
      page: 'executions',
      label: 'Search order-ord-064',
      query: "WorkflowId = 'order-ord-064'",
    });
  });
  test('an update that is not found fits a validator rejection', () => {
    const view = describeReconciliation(
      { state: 'unresolved', reason: 'not-found' },
      {
        operation: 'workflow.update',
        updateId: 'u',
        execution: {
          kind: 'workflow-execution',
          connectionId: 'local',
          namespace: 'default',
          workflowId: 'w',
          runId,
        },
      },
    );
    expect(view.title).toBe('Unresolved: not found');
    expect(view.body.join('')).toMatch(/rejection by the validator/);
  });
  test('an observed run names its status as a badge word', () => {
    const view = describeReconciliation(
      {
        state: 'observed-run',
        workflow: {
          status: 'terminated',
          execution: { namespace: 'default', workflowId: 'w', runId },
        },
      },
      startReceipt,
    );
    expect(view.title).toBe('Temporal shows the run closed');
    expect(view.body).toContainEqual({ status: 'Terminated' });
  });
  const execution = {
    kind: 'workflow-execution' as const,
    connectionId: 'local',
    namespace: 'default',
    workflowId: 'contract-mwocu55m',
    runId,
  };
  test('an observed update leads to the run it was sent to', () => {
    const view = describeReconciliation(
      {
        state: 'observed-update',
        update: {
          stage: 'accepted',
          updateId: 'amend-9',
          execution: { workflowId: 'contract-mwocu55m' },
        },
      },
      { operation: 'workflow.update', updateId: 'amend-9', execution },
    );
    expect(view.link).toMatchObject({
      label: 'Open the run',
      page: 'run-now',
      namespace: 'default',
      workflowId: 'contract-mwocu55m',
      runId,
    });
  });
  const batchAnswer = (
    state: string,
    complete: string,
    total: string,
    failed: string,
  ) => ({
    state: 'observed-batch',
    batch: {
      jobId: 'signal-reprice',
      state,
      totalOperationCount: total,
      completeOperationCount: complete,
      failureOperationCount: failed,
    },
  });
  const batchReceipt = (operation: 'batch.start' | 'batch.stop') => ({
    operation,
    namespace: 'default',
    jobId: 'signal-reprice',
  });
  test('batch counts take thousands separators and a failure count appears only when there is one', () => {
    const view = describeReconciliation(
      batchAnswer('completed', '1204', '1204', '0'),
      batchReceipt('batch.start'),
    );
    expect(view.body.join('')).toBe(
      'Batch signal-reprice is completed: 1,204 of 1,204 handled.',
    );
    const running = describeReconciliation(
      batchAnswer('running', '40', '60', '1'),
      batchReceipt('batch.start'),
    );
    expect(running.body.join('')).toBe(
      'Batch signal-reprice is running: 41 of 60 handled, 1 failed.',
    );
  });
  test('batch counts stay exact above the safe integer range', () => {
    const view = describeReconciliation(
      batchAnswer('running', '9007199254740992', '9007199254740995', '1'),
      batchReceipt('batch.start'),
    );
    expect(view.body.join('')).toBe(
      'Batch signal-reprice is running: 9,007,199,254,740,993 of 9,007,199,254,740,995 handled, 1 failed.',
    );
  });
  test('a stop that finds the batch already completed says the stop may have had nothing to do', () => {
    const view = describeReconciliation(
      batchAnswer('completed', '1204', '1204', '0'),
      batchReceipt('batch.stop'),
    );
    expect(view.body.join('')).toBe(
      'Batch signal-reprice is completed: 1,204 of 1,204 handled. It had already finished before the stop was journaled, so the stop may have had nothing to do.',
    );
  });
  test('statusWord and the store test', () => {
    expect(statusWord('timed-out')).toBe('Timed out');
    expect(receiptStoreMissing('host-configuration')).toBe(true);
    expect(receiptStoreMissing('available')).toBe(false);
  });
});

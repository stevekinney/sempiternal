import { expect, test } from 'vitest';
import {
  batchOperations,
  TemporalOperationError,
  type OperationTransport,
  type RecoveryReceipt,
} from 'sempiternal-web';
import { createCommandOperation } from '../../src/resources/command-operation.svelte.js';
import { tabCommandHistory } from '../../src/resources/tab-command-history.svelte.js';

const receipt = {
  operation: 'batch.start',
  namespace: 'default',
  jobId: 'job-1',
} as RecoveryReceipt;
const unknownOutcome = new TemporalOperationError({
  code: 'UNKNOWN_OUTCOME',
  operationId: 'batch.start',
  message: 'The answer was lost.',
  retry: 'reconcile-first',
  outcome: 'unknown',
});

function transportRecording(calls: string[]) {
  return {
    context: { connectionId: 'local', authorizationKey: 'k' },
    async execute(operation: { descriptor: { id: string } }) {
      calls.push(operation.descriptor.id);
      if (operation.descriptor.id === 'receipt.reconcile')
        return { state: 'unresolved', reason: 'not-found' };
      throw unknownOutcome;
    },
  } as unknown as OperationTransport;
}

test('an unknown outcome reconciles once and never dispatches the command a second time', async () => {
  const calls: string[] = [];
  const invalidated: string[][] = [];
  const operation = createCommandOperation({
    transport: () => transportRecording(calls),
    scope: () => ({ connectionId: 'local', namespace: 'default' }),
    invalidate: (invalidates) => invalidated.push([...invalidates]),
  });
  const target = {
    kind: 'namespace',
    connectionId: 'local',
    namespace: 'default',
  } as const;
  await expect(
    operation.run(batchOperations.start, {} as never, target, () => receipt),
  ).rejects.toMatchObject({
    detail: { code: 'UNKNOWN_OUTCOME' },
  });
  expect(calls).toEqual(['batch.start', 'receipt.reconcile']);
  expect(operation.reconciliation).toMatchObject({ state: 'reconciled' });
  expect(invalidated).toEqual([]);
  operation.dispose();
});

test("a command is recorded in this tab's history as it is sent and again with its outcome", async () => {
  tabCommandHistory.clear();
  const operation = createCommandOperation({
    transport: () => transportRecording([]),
    scope: () => ({ connectionId: 'local', namespace: 'default' }),
  });
  const target = {
    kind: 'namespace',
    connectionId: 'local',
    namespace: 'default',
  } as const;
  await expect(
    operation.run(
      batchOperations.start,
      {} as never,
      target,
      () => receipt,
      'Start batch job-1',
    ),
  ).rejects.toBeInstanceOf(TemporalOperationError);
  expect(tabCommandHistory.commands).toHaveLength(1);
  expect(tabCommandHistory.commands[0]).toMatchObject({
    connectionId: 'local',
    namespace: 'default',
    operation: 'batch.start',
    title: 'Start batch job-1',
    status: 'error',
    error: { code: 'UNKNOWN_OUTCOME', outcome: 'unknown' },
    receipt,
  });
  operation.dispose();
  tabCommandHistory.clear();
});

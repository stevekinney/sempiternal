import { describe, expect, test } from 'vitest';
import {
  TemporalOperationError,
  type OperationError,
  type OperationTransport,
  type RecoveryReceipt,
} from 'sempiternal-web';
import { reconcileUnknownOutcome } from '../../src/resources/reconcile-policy.js';

const detail = (code: OperationError['code']): OperationError => ({
  code,
  operationId: 'workflow.update',
  message: 'm',
  retry: code === 'UNKNOWN_OUTCOME' ? 'reconcile-first' : 'do-not-retry',
  outcome: code === 'UNKNOWN_OUTCOME' ? 'unknown' : 'not-dispatched',
});
const receipt: RecoveryReceipt = {
  operation: 'batch.start',
  namespace: 'default',
  jobId: 'job-1',
} as RecoveryReceipt;

function recordingTransport(
  answer: unknown = { state: 'unresolved', reason: 'not-found' },
) {
  const calls: string[] = [];
  const transport = {
    context: { connectionId: 'local', authorizationKey: 'k' },
    execute: async (operation: { descriptor: { id: string } }) => {
      calls.push(operation.descriptor.id);
      return answer;
    },
  } as unknown as OperationTransport;
  return { calls, transport };
}

describe('reconcile policy', () => {
  test('an unknown outcome triggers receipt.reconcile exactly once and never the original command', async () => {
    const { calls, transport } = recordingTransport();
    const result = await reconcileUnknownOutcome(
      transport,
      new TemporalOperationError(detail('UNKNOWN_OUTCOME')),
      () => receipt,
    );
    expect(result?.state).toBe('reconciled');
    expect(calls).toEqual(['receipt.reconcile']);
  });

  test('any other error is left to the caller and reads nothing', async () => {
    const { calls, transport } = recordingTransport();
    expect(
      await reconcileUnknownOutcome(
        transport,
        new TemporalOperationError(detail('FORBIDDEN')),
        () => receipt,
      ),
    ).toBeUndefined();
    expect(
      await reconcileUnknownOutcome(transport, new Error('x'), () => receipt),
    ).toBeUndefined();
    expect(calls).toEqual([]);
  });

  test('without a receipt to reconcile it reads nothing and reports the original error', async () => {
    const { calls, transport } = recordingTransport();
    const result = await reconcileUnknownOutcome(
      transport,
      new TemporalOperationError(detail('UNKNOWN_OUTCOME')),
      () => undefined,
    );
    expect(result).toMatchObject({
      state: 'failed',
      error: { code: 'UNKNOWN_OUTCOME' },
    });
    expect(calls).toEqual([]);
  });

  test('a failing reconcile is reported and is not retried', async () => {
    const calls: string[] = [];
    const transport = {
      context: { connectionId: 'local', authorizationKey: 'k' },
      execute: async (operation: { descriptor: { id: string } }) => {
        calls.push(operation.descriptor.id);
        throw new TemporalOperationError(detail('INTERNAL'));
      },
    } as unknown as OperationTransport;
    const result = await reconcileUnknownOutcome(
      transport,
      new TemporalOperationError(detail('UNKNOWN_OUTCOME')),
      () => receipt,
    );
    expect(result).toMatchObject({
      state: 'failed',
      error: { code: 'INTERNAL' },
    });
    expect(calls).toEqual(['receipt.reconcile']);
  });
});

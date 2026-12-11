import {
  reconcileReceiptOperation,
  TemporalOperationError,
} from 'sempiternal-web';
import type {
  OperationError,
  OperationTransport,
  RecoveryReceipt,
} from 'sempiternal-web';

export type Reconciliation =
  | { state: 'reconciled'; result: Awaited<ReturnType<typeof reconcile>> }
  | { state: 'failed'; error: OperationError };

function reconcile(
  transport: OperationTransport,
  receipt: RecoveryReceipt,
  signal?: AbortSignal,
) {
  return transport.execute(
    reconcileReceiptOperation,
    { receipt },
    signal === undefined ? undefined : { signal },
  );
}

/**
 * The one policy for a command whose outcome is not known: read what Temporal shows with
 * `receipt.reconcile`, exactly once, and never dispatch the original command again. The kit adds
 * this once because `createCommandTracker.run` does not drive reconciliation itself.
 *
 * Returns `undefined` when the error is not an unknown outcome, so the caller handles it normally.
 */
export async function reconcileUnknownOutcome(
  transport: OperationTransport,
  error: unknown,
  receiptFor: () => RecoveryReceipt | undefined,
  signal?: AbortSignal,
): Promise<Reconciliation | undefined> {
  if (
    !(error instanceof TemporalOperationError) ||
    error.detail.code !== 'UNKNOWN_OUTCOME'
  )
    return undefined;
  const receipt = receiptFor();
  if (receipt === undefined) {
    return { state: 'failed', error: error.detail };
  }
  try {
    return {
      state: 'reconciled',
      result: await reconcile(transport, receipt, signal),
    };
  } catch (cause) {
    if (cause instanceof TemporalOperationError)
      return { state: 'failed', error: cause.detail };
    throw cause;
  }
}

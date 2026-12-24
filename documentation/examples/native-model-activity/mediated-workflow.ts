import {
  ActivityCancellationType,
  ActivityFailure,
  ApplicationFailure,
  CancellationScope,
  isCancellation,
  proxyActivities,
} from '@temporalio/workflow';
import type {
  createMediatedModelActivities,
  MediatedModelResult,
} from './mediated.ts';

type Activities = ReturnType<typeof createMediatedModelActivities>;

// One attempt: a retry could dispatch again after the gateway had admitted the call.
const { dispatchMediatedModel } = proxyActivities<Activities>({
  startToCloseTimeout: '10 seconds',
  heartbeatTimeout: '2 seconds',
  cancellationType: ActivityCancellationType.WAIT_CANCELLATION_COMPLETED,
  retry: { maximumAttempts: 1 },
});

// A lookup dispatches nothing, so it can be retried.
const { lookUpMediatedReceipt } = proxyActivities<Activities>({
  startToCloseTimeout: '10 seconds',
  retry: { initialInterval: '1 second', maximumAttempts: 3 },
});

/** Failures that settle the call. After anything else it may have been admitted. */
const finalFailures = new Set([
  'UnknownModelAccount',
  'ModelExecutionRequired',
  'GatewayCredentialUnavailable',
  'ModelInputUnavailable',
  'ModelGatewayUnavailable',
  'ModelGatewayDenied',
]);

function failureType(error: unknown) {
  if (
    error instanceof ActivityFailure &&
    error.cause instanceof ApplicationFailure
  ) {
    return error.cause.type ?? undefined;
  }
}

export async function mediatedModelWorkflow(
  accountRef: string,
  operationId: string,
  inputRef: string,
): Promise<MediatedModelResult> {
  try {
    const result = await dispatchMediatedModel(
      accountRef,
      operationId,
      inputRef,
    );
    if (result.status !== 'unresolved') return result;
  } catch (error) {
    // The Activity reports cancellation only when nothing was sent: there is no call to
    // look up, and the Workflow ends as canceled.
    if (isCancellation(error)) throw error;
    if (finalFailures.has(failureType(error) ?? '')) throw error;
  }
  try {
    // Canceling stops the wait for a response, not the question of what happened.
    return await CancellationScope.nonCancellable(() =>
      lookUpMediatedReceipt(accountRef, operationId),
    );
  } catch (error) {
    // A denial is final however it arrives.
    if (failureType(error) === 'ModelGatewayDenied') throw error;
    return { status: 'unresolved', verdict: 'unverified' };
  }
}

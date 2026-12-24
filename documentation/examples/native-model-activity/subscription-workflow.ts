import {
  ActivityCancellationType,
  ActivityFailure,
  ApplicationFailure,
  condition,
  defineQuery,
  defineUpdate,
  proxyActivities,
  setHandler,
} from '@temporalio/workflow';
import type {
  createSubscriptionActivities,
  SubscriptionCallStatus,
  SubscriptionReference,
} from './subscription.ts';

// One attempt: a retry could send the request again after the provider had received it.
const { invokeSubscriptionModel } = proxyActivities<
  ReturnType<typeof createSubscriptionActivities>
>({
  startToCloseTimeout: '30 seconds',
  heartbeatTimeout: '2 seconds',
  cancellationType: ActivityCancellationType.WAIT_CANCELLATION_COMPLETED,
  retry: { maximumAttempts: 1 },
});

export const subscriptionCallStatus = defineQuery<SubscriptionCallStatus>(
  'subscriptionCallStatus',
);
export const resumeModelCall = defineUpdate<void, [SubscriptionReference]>(
  'resumeModelCall',
);

/** Failures a person can fix. Every other one ends the Workflow. */
const pausing = new Set([
  'ModelReauthorizationRequired',
  'ModelPermissionSuspended',
  'ModelQuotaExhausted',
]);

function pauseReason(error: unknown) {
  if (
    error instanceof ActivityFailure &&
    error.cause instanceof ApplicationFailure &&
    pausing.has(error.cause.type ?? '')
  ) {
    return String(error.cause.details?.[0]);
  }
}

function refuse(message: string) {
  return ApplicationFailure.nonRetryable(message, 'ModelResumeRefused');
}

export async function subscriptionModelWorkflow(
  reference: SubscriptionReference,
  operationId: string,
  fixtureInput: 'hello',
): Promise<string> {
  let current = reference;
  let paused: string | undefined;
  const used = new Set([reference?.selectionId]);

  setHandler(subscriptionCallStatus, () =>
    paused === undefined
      ? { status: 'running' }
      : { status: 'paused', reason: paused },
  );
  setHandler(
    resumeModelCall,
    // It changes state before any await, so a second Update finds the Workflow running.
    (next) => {
      used.add(next.selectionId);
      current = next;
      paused = undefined;
    },
    {
      validator(next) {
        if (paused === undefined) throw refuse('The Workflow is not paused.');
        if (next?.connectionId !== current.connectionId)
          throw refuse('The reference names another connection.');
        if (
          typeof next.selectionId !== 'string' ||
          !Number.isSafeInteger(next.revision)
        )
          throw refuse('The reference is malformed.');
        if (used.has(next.selectionId))
          throw refuse('The selection was already used.');
      },
    },
  );

  for (;;) {
    try {
      return await invokeSubscriptionModel(current, operationId, fixtureInput);
    } catch (error) {
      paused = pauseReason(error);
      if (paused === undefined) throw error;
      // Only the Update resumes: the Workflow never looks for another selection.
      await condition(() => paused === undefined);
    }
  }
}

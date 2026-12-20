import {
  ActivityCancellationType,
  proxyActivities,
} from '@temporalio/workflow';
import type { createModelActivities } from './activities.ts';

const { invokeModel } = proxyActivities<
  ReturnType<typeof createModelActivities>
>({
  startToCloseTimeout: '10 seconds',
  heartbeatTimeout: '2 seconds',
  cancellationType: ActivityCancellationType.WAIT_CANCELLATION_COMPLETED,
  retry: { maximumAttempts: 1 },
});

export async function nativeModelWorkflow(
  accountRef: string,
  operationId: string,
  fixtureInput: 'hello',
): Promise<string> {
  return invokeModel(accountRef, operationId, fixtureInput);
}

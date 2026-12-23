import { continueAsNew, proxyActivities } from '@temporalio/workflow';
import type { CustomerOperationWorkflowInput } from 'sempiternal-web/server';

/**
 * The sample registered Workflow: run the registered Activity on the registered
 * queue, under the registered timeouts, with the caller's business arguments.
 */
export async function customerOperationWorkflow(
  input: CustomerOperationWorkflowInput,
): Promise<string> {
  const activities = proxyActivities<
    Record<string, (...arguments_: unknown[]) => Promise<string>>
  >({
    taskQueue: input.activityTaskQueue,
    scheduleToStartTimeout: input.scheduleToStartTimeout,
    scheduleToCloseTimeout: input.scheduleToCloseTimeout,
  });
  return activities[input.activityName]!(...input.arguments);
}

/** Moves the operation to a later Run, then finishes there. */
export async function continuedOperationWorkflow(
  input: CustomerOperationWorkflowInput,
): Promise<string> {
  if (input.arguments.length) await continueAsNew({ ...input, arguments: [] });
  return 'continued';
}

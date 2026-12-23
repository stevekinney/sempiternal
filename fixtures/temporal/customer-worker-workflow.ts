import { proxyActivities } from '@temporalio/workflow';
import * as approval from 'sempiternal-web/approval/workflow';

export async function customerActivityWorkflow(input: {
  activity: string;
  taskQueue: string;
  attempts: number;
}): Promise<string> {
  const activities = proxyActivities<Record<string, () => Promise<string>>>({
    taskQueue: input.taskQueue,
    startToCloseTimeout: '1 minute',
    retry: { initialInterval: '100ms', maximumAttempts: input.attempts },
  });
  return activities[input.activity]!();
}

/** Keeps the public Workflow entry in this bundle for the dependency check. */
export async function approvalExportsWorkflow(): Promise<string[]> {
  return Object.keys(approval);
}

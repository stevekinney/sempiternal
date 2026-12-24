import {
  ActivityCancellationType,
  proxyActivities,
} from '@temporalio/workflow';
import * as approval from 'sempiternal-web/approval/workflow';

export async function customerActivityWorkflow(input: {
  activity: string;
  taskQueue: string;
  attempts: number;
  /** Shortened to have an unanswered attempt retried. */
  startToCloseTimeout?: '10s';
  /** The Activity's one argument, when it takes one. */
  input?: unknown;
  /** Lets cancellation reach the Activity, and waits for its outcome. */
  heartbeatTimeout?: '5s';
}): Promise<string> {
  const activities = proxyActivities<
    Record<string, (...arguments_: unknown[]) => Promise<string>>
  >({
    taskQueue: input.taskQueue,
    startToCloseTimeout: input.startToCloseTimeout ?? '1 minute',
    retry: {
      initialInterval: '100ms',
      maximumInterval: '1s',
      maximumAttempts: input.attempts,
    },
    ...(input.heartbeatTimeout && {
      heartbeatTimeout: input.heartbeatTimeout,
      cancellationType: ActivityCancellationType.WAIT_CANCELLATION_COMPLETED,
    }),
  });
  return activities[input.activity]!(
    ...(input.input === undefined ? [] : [input.input]),
  );
}

/** Keeps the public Workflow entry in this bundle for the dependency check. */
export async function approvalExportsWorkflow(): Promise<string[]> {
  return Object.keys(approval);
}

import {
  executeChild,
  proxyActivities,
  sleep,
  workflowInfo,
} from '@temporalio/workflow';

export {
  echoWorkflow,
  heldUpdateWorkflow,
  manyHistoryEvents,
  probeWorkflow,
} from '../workflows.ts';
import { echoWorkflow } from '../workflows.ts';

export async function durableTimer(delayMs: number) {
  const dueAt = Date.now() + delayMs;
  await sleep(delayMs);
  return dueAt;
}

export async function fanOut(values: string[], taskQueue: string) {
  return Promise.all(
    values.map((value, index) =>
      executeChild(echoWorkflow, {
        args: [value],
        taskQueue,
        workflowId: `${workflowInfo().workflowId}-child-${index}`,
      }),
    ),
  );
}

export async function recoverActivity(value: string, taskQueue: string) {
  const { recover } = proxyActivities<{
    recover(value: string): Promise<{ value: string; attempt: number }>;
  }>({
    taskQueue,
    startToCloseTimeout: '10s',
    retry: { maximumAttempts: 2, initialInterval: '1s' },
  });
  return recover(value);
}

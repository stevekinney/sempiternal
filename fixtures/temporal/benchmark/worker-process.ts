import { Context } from '@temporalio/activity';
import {
  NativeConnection,
  Worker,
  type WorkerOptions,
} from '@temporalio/worker';
import { setTimeout as sleep } from 'node:timers/promises';

export type WorkerRole =
  'workflow' | 'activity' | 'fairness' | 'recovery' | 'combined';

const [address, namespace, taskQueue, role, bundle] = process.argv.slice(2);
if (!address || !namespace || !taskQueue || !role || !bundle)
  throw new Error('Missing worker configuration');
const connection = await NativeConnection.connect({
  address,
  ...(process.env.BENCHMARK_TLS === '1' && { tls: true }),
  ...(process.env.BENCHMARK_API_KEY && {
    apiKey: process.env.BENCHMARK_API_KEY,
  }),
});
try {
  const worker = await Worker.create({
    connection,
    namespace,
    taskQueue,
    ...(['workflow', 'combined'].includes(role) && {
      workflowBundle: { codePath: bundle },
    }),
    maxCachedWorkflows: 0,
    maxConcurrentWorkflowTaskExecutions: 8,
    maxConcurrentActivityTaskExecutions: role === 'fairness' ? 1 : 8,
    workflowTaskPollerBehavior: { type: 'simple-maximum', maximum: 1 },
    activityTaskPollerBehavior: { type: 'simple-maximum', maximum: 1 },
    ...(role === 'activity' || role === 'combined'
      ? {
          activities: {
            async echoActivity(value: string) {
              return value;
            },
          },
        }
      : {}),
    ...(role === 'fairness' && {
      activities: {
        async recordDispatch(value: string) {
          const dispatchedAt = Date.now();
          await sleep(100);
          return { value, dispatchedAt };
        },
      },
    }),
    ...(role === 'recovery' && {
      activities: {
        async recover(value: string) {
          const { attempt, workflowExecution } = Context.current().info;
          process.send?.({
            type: 'in-flight',
            workflowId: workflowExecution?.workflowId,
            attempt,
          });
          await sleep(200);
          return { value, attempt };
        },
      },
    }),
  } satisfies WorkerOptions);
  await worker.runUntil(async () => {
    process.send?.({ type: 'ready' });
    await new Promise<void>((resolve) => {
      process.once('message', () => resolve());
      process.once('disconnect', () => resolve());
    });
  });
} finally {
  await connection.close();
  if (process.connected) process.disconnect?.();
}

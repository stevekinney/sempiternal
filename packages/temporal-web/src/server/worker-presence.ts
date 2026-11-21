import { z } from 'zod';
import type { OperationError } from '../protocol.js';
import {
  identifierSchema,
  namespaceSchema,
  workflowExecutionSchema,
} from '../references.js';
import type { TaskQueueReference } from '../references.js';
import { isTaskQueueSection } from '../task-queue.js';
import { workerOperations } from '../operations/workers.js';
import type { WorkerPresence } from '../worker-presence.js';
import { workflowOperations } from '../workflow.js';
import { operationTimeout } from './execute.js';
import type { InstalledOperation, OperationExecutor } from './execute.js';
import { describedWorkflowTaskQueue } from './workflow-information.js';

const namedQueue = z.object({
  namespace: namespaceSchema,
  taskQueue: identifierSchema,
});
const targetedRun = z.object({ execution: workflowExecutionSchema });

/** How much of a worker-dependent call's deadline is held back to diagnose the task queue. */
export function diagnosisReserve(totalMs: number) {
  return Math.max(25, Math.min(2_000, Math.floor(totalMs / 4)));
}

function timedOutWaitingForWorker(error: OperationError) {
  if (error.code === 'DEADLINE_EXCEEDED') return true;
  // Our own abort surfaces as gRPC CANCELLED (1); Temporal's deadline as DEADLINE_EXCEEDED (4).
  return (
    error.code === 'UNKNOWN_OUTCOME' &&
    (error.grpcCode === 1 || error.grpcCode === 4)
  );
}

function shorten(name: string) {
  return name.length > 200 ? `${name.slice(0, 199)}…` : name;
}

function explain(error: OperationError, presence: WorkerPresence) {
  const queue = `task queue ${shorten(presence.taskQueue)}`;
  const seen =
    presence.recentPollers === 0
      ? `No worker has polled ${queue} recently`
      : `${presence.recentPollers} worker${presence.recentPollers === 1 ? '' : 's'} polled ${queue} recently`;
  if (error.code === 'UNKNOWN_OUTCOME')
    return presence.recentPollers === 0
      ? `${seen}, so the Update has not run. Temporal can still deliver it if a worker starts; check it with workflow.poll-update before sending it again.`
      : `${seen}, but the outcome could not be confirmed before the deadline. Check it with workflow.poll-update before sending it again.`;
  return presence.recentPollers === 0
    ? `${seen}, so nothing could answer. Start a worker for that task queue, then try again.`
    : `${seen}, but none answered before the deadline.`;
}

/**
 * Wrap each operation a worker must answer so that, when it runs out of time, the error says
 * whether any worker is polling the Workflow's task queue. The inner call gets most of the
 * caller's deadline; the rest pays for the diagnosis, which runs through `execute` so that the
 * caller's own authorization for describe and task queue reads applies. A diagnosis that is
 * denied or fails leaves the original error as it was.
 */
export function installWorkerDiagnosis(
  operations: readonly InstalledOperation[],
  execute: OperationExecutor['execute'],
): InstalledOperation[] {
  return operations.map((operation) => {
    if (!operation.descriptor.requiresWorker) return operation;
    return {
      ...operation,
      async invoke(input, request, options = {}, hooks = {}) {
        const total = operationTimeout(options, hooks);
        const reserve = diagnosisReserve(total);
        const result = await operation.invoke(
          input,
          request,
          { ...options, timeoutMs: total - reserve },
          hooks,
        );
        if (
          result.ok ||
          options.signal?.aborted ||
          !timedOutWaitingForWorker(result.error)
        )
          return result;
        const deadline = Date.now() + reserve;
        const read = async (id: string, readInput: unknown) => {
          const remaining = deadline - Date.now();
          if (remaining <= 0) return undefined;
          const answer = await execute(id, readInput, request.scope, request, {
            signal: options.signal,
            timeoutMs: remaining,
          });
          return answer.ok ? answer.data : undefined;
        };
        try {
          const named = namedQueue.safeParse(input);
          const run = targetedRun.safeParse(input);
          let namespace: string | undefined;
          let taskQueue: string | undefined;
          if (named.success) {
            ({ namespace, taskQueue } = named.data);
          } else if (run.success) {
            namespace = run.data.execution.namespace;
            const described = workflowOperations.describe.output.safeParse(
              await read(workflowOperations.describe.descriptor.id, {
                selector: run.data.execution,
              }),
            );
            if (described.success)
              taskQueue = describedWorkflowTaskQueue(
                described.data.observation,
              );
          }
          if (!namespace || !taskQueue) return result;
          const queue: TaskQueueReference = {
            kind: 'task-queue',
            connectionId: request.scope.connectionId,
            namespace,
            taskQueue,
            taskType: 'workflow',
          };
          const section = workerOperations.queueSection.output.safeParse(
            await read(workerOperations.queueSection.descriptor.id, {
              queue,
              section: 'pollers',
            }),
          ).data;
          if (!section || !isTaskQueueSection(section, 'pollers'))
            return result;
          const presence: WorkerPresence = {
            taskQueue,
            recentPollers: section.pollers.length,
            observedAt: Date.now(),
          };
          return {
            ...result,
            error: {
              ...result.error,
              message: explain(result.error, presence),
              details: { ...result.error.details, worker: presence },
              retry:
                result.error.code === 'DEADLINE_EXCEEDED' &&
                presence.recentPollers === 0
                  ? 'do-not-retry'
                  : result.error.retry,
            },
          };
        } catch {
          return result;
        }
      },
    };
  });
}

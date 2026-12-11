// Whether a worker polls the run's task queue, as the page learned it. An open run's explanation
// already says (it reads the queue's pollers); a run it did not explain (a closed run, or one whose
// explanation failed) is asked through `task-queue.section`. Either way it is an observation, not a
// guarantee, and a queue the description does not name leaves the answer unknown.
import type { WorkerPresence } from 'sempiternal-web';
import type { WorkflowDescription } from '../../../lib/run/operations.js';
import type { ExplainReading } from '../../../lib/run/run-state.js';

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const nonEmpty = (value: unknown): string | undefined =>
  typeof value === 'string' && value !== '' ? value : undefined;

/** The task queue the run's description names, from its execution configuration. */
export function queueOf(description: WorkflowDescription): string | undefined {
  const observation: unknown = description.observation;
  if (!isRecord(observation)) return undefined;
  const configuration = observation.executionConfig;
  const queue = isRecord(configuration) ? configuration.taskQueue : undefined;
  const named = isRecord(queue) ? nonEmpty(queue.name) : undefined;
  if (named !== undefined) return named;
  const info = observation.workflowExecutionInfo;
  return isRecord(info) ? nonEmpty(info.taskQueue) : undefined;
}

/** The presence an explanation observed, when it observed a count. */
export function presenceOfExplanation(
  explain: ExplainReading,
): WorkerPresence | undefined {
  if (explain.state !== 'read') return undefined;
  const { taskQueue } = explain.explanation;
  if (taskQueue.state !== 'observed') return undefined;
  if (taskQueue.recentPollers.state !== 'reported') return undefined;
  return {
    taskQueue: taskQueue.name,
    recentPollers: taskQueue.recentPollers.count,
    observedAt: taskQueue.observedAt,
  };
}

export type Workers = 'polling' | 'none' | 'unknown';

export const workersOf = (presence: WorkerPresence | undefined): Workers =>
  presence === undefined
    ? 'unknown'
    : presence.recentPollers > 0
      ? 'polling'
      : 'none';

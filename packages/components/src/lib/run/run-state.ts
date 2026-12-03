// What a run is, decided once. `workflow.describe` says how the run stands and `workflow.explain`
// says whether a worker polls its task queue. Everything the run frame and the Now page draw from
// that (the header badge, which tabs are offered, whether the rail shows the queue, whether a
// worker warning is due) reads this one value, so no part of the page can disagree with another.

import type { WorkflowDescription, WorkflowExplanation } from './operations.js';

export type ClosedStatus =
  | 'completed'
  | 'failed'
  | 'canceled'
  | 'terminated'
  | 'continued-as-new'
  | 'timed-out';

const closedStatuses: ReadonlySet<string> = new Set<ClosedStatus>([
  'completed',
  'failed',
  'canceled',
  'terminated',
  'continued-as-new',
  'timed-out',
]);

/** Whether a worker polls the run's task queue, as the last observation of it said. */
export type WorkerPresenceState = 'polling' | 'none' | 'unknown';

export type RunState =
  | {
      phase: 'open';
      /** `running` and `paused` are the two open statuses; anything else the server sends is `unknown`. */
      status: 'running' | 'paused' | 'unknown';
      workers: WorkerPresenceState;
      /** The task queue the explanation observed, when it observed one. */
      queue: string | undefined;
    }
  | { phase: 'closed'; status: ClosedStatus };

export type ExplainReading =
  | { state: 'read'; explanation: WorkflowExplanation }
  | { state: 'failed'; code: string }
  | { state: 'skipped' };

export function workersOf(explain: ExplainReading | undefined): {
  workers: WorkerPresenceState;
  queue: string | undefined;
} {
  if (explain?.state !== 'read')
    return { workers: 'unknown', queue: undefined };
  const { taskQueue } = explain.explanation;
  if (taskQueue.state !== 'observed')
    return { workers: 'unknown', queue: undefined };
  if (taskQueue.recentPollers.state !== 'reported')
    return { workers: 'unknown', queue: taskQueue.name };
  return {
    workers: taskQueue.recentPollers.count > 0 ? 'polling' : 'none',
    queue: taskQueue.name,
  };
}

/** Derives the run's state. This is the only place a status becomes open, open with no worker, or closed. */
export function deriveRunState(
  description: Pick<WorkflowDescription, 'status'>,
  explain: ExplainReading | undefined,
): RunState {
  if (closedStatuses.has(description.status))
    return { phase: 'closed', status: description.status as ClosedStatus };
  const status =
    description.status === 'running' || description.status === 'paused'
      ? description.status
      : 'unknown';
  return { phase: 'open', status, ...workersOf(explain) };
}

const words: Record<string, string> = {
  running: 'Running',
  paused: 'Paused',
  unknown: 'Unknown',
  completed: 'Completed',
  failed: 'Failed',
  canceled: 'Canceled',
  terminated: 'Terminated',
  'continued-as-new': 'Continued as new',
  'timed-out': 'Timed out',
};

/** The one word the header badge says for a run. */
export const statusWordOf = (state: RunState): string =>
  words[state.status] ?? 'Unknown';

/** Whether the run has closed. */
export const isClosed = (state: RunState | undefined) =>
  state?.phase === 'closed';

/** The Failure tab is offered to a run that closed with a failure, and to no other. */
export const failureOffered = (state: RunState | undefined) =>
  state?.phase === 'closed' && state.status === 'failed';

export type RunTab =
  'now' | 'history' | 'failure' | 'messages' | 'payloads' | 'actions';
export const runTabs: readonly { tab: RunTab; label: string }[] = [
  { tab: 'now', label: 'Now' },
  { tab: 'history', label: 'History' },
  { tab: 'failure', label: 'Failure' },
  { tab: 'messages', label: 'Messages' },
  { tab: 'payloads', label: 'Payloads' },
  { tab: 'actions', label: 'Actions' },
];

/** The tabs a run offers: every tab, with Failure only for a run that closed with a failure. */
export const offeredTabs = (state: RunState | undefined) =>
  runTabs.filter(({ tab }) => tab !== 'failure' || failureOffered(state));

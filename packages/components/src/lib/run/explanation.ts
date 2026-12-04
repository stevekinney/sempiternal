// The words the Now page says about a run, derived from what `workflow.explain` returned. Nothing
// here claims more than the observations show: a caveat is said once, by the headline, and only
// when the history is partial or unavailable or the blocker is unknown.

import type { WorkflowExplanation } from './operations.js';

type PendingWork = Extract<
  WorkflowExplanation['blocking'],
  { state: 'observed-pending-work' }
>['work'][number];

export const pendingKindText: Record<PendingWork['kind'], string> = {
  'workflow-task': 'Workflow task',
  activity: 'Activity',
  timer: 'Timer',
  'child-workflow': 'Child workflow',
  nexus: 'Nexus operation',
};

/** The sentence an error code reads as, for a read that did not answer. */
export const readErrorText: Record<string, string> = {
  FORBIDDEN: 'The connection is not allowed to read this',
  UNAUTHENTICATED: 'The connection is not signed in',
  UNAVAILABLE: 'The server did not answer',
  DEADLINE_EXCEEDED: 'The read ran out of time',
  NOT_FOUND: 'The server does not know this run',
};
export const readErrorSentence = (code: string) =>
  readErrorText[code] ?? 'The read did not finish';

const partialReason = {
  limit:
    'The read stopped at its event limit. Later events exist that this explanation did not see.',
  gap: 'A page of History was missing between two pages that were read.',
  'read-failed':
    'A page of History could not be read, so the rest was not sampled.',
} as const;

/** The one caveat of the page, or `undefined` when the observations are complete and name the blocker. */
export function caveatOf(explanation: WorkflowExplanation): string | undefined {
  const { history, blocking } = explanation;
  if (history.state === 'partial')
    return `${partialReason[history.reason]} This may be missing something.`;
  if (history.state === 'unavailable')
    return `${readErrorSentence(history.code)}, so this rests on Describe alone.`;
  if (blocking.state === 'unknown')
    return 'Nothing pending was reported, so these observations cannot say what the run is waiting for.';
  return undefined;
}

export type Headline =
  | { kind: 'paused' }
  | { kind: 'deciding' }
  /** A Workflow Task is pending and no worker polls the queue, so nothing is deciding anything. */
  | { kind: 'no-worker' }
  /** A Workflow Task has failed and is being retried, so the worker is not simply deciding. */
  | { kind: 'task-retrying'; attempt: number }
  | {
      kind: 'waiting';
      /** What the first pending item is, such as `activity`, and its name when there is one. */
      noun: string;
      name: string | undefined;
      more: number;
    }
  | { kind: 'unknown' };

/** What the Spotlight says. `nameOf` turns a pending item into the name a person reads. */
export function headlineOf(
  explanation: WorkflowExplanation,
  nameOf: (item: PendingWork) => string | undefined,
  workers: 'polling' | 'none' | 'unknown' = 'unknown',
): Headline {
  const { blocking } = explanation;
  if (blocking.state === 'paused') return { kind: 'paused' };
  if (blocking.state !== 'observed-pending-work') return { kind: 'unknown' };
  const first = blocking.work[0];
  if (first === undefined) return { kind: 'unknown' };
  const retried = blocking.work.find(
    (item) => item.kind === 'workflow-task' && (item.attempt ?? 1) > 1,
  );
  if (retried !== undefined && workers !== 'none')
    return { kind: 'task-retrying', attempt: retried.attempt ?? 1 };
  if (first.kind === 'workflow-task')
    return workers === 'none' ? { kind: 'no-worker' } : { kind: 'deciding' };
  return {
    kind: 'waiting',
    noun: first.kind === 'child-workflow' ? 'child workflow' : first.kind,
    name: nameOf(first),
    more: blocking.work.length - 1,
  };
}

/** The plain text of a headline, for the page title and the specs' accessible names. */
export function headlineText(headline: Headline): string {
  switch (headline.kind) {
    case 'paused':
      return 'This run is paused';
    case 'deciding':
      return 'The worker is deciding what to do next';
    case 'no-worker':
      return 'Waiting for a worker';
    case 'task-retrying':
      return `Workflow task is being retried, attempt ${headline.attempt}`;
    case 'unknown':
      return 'The observations leave the blocker unknown';
    case 'waiting':
      return `Waiting on ${headline.noun}${headline.name === undefined ? '' : ` ${headline.name}`}${headline.more > 0 ? ` and ${headline.more} more` : ''}`;
  }
}

/** `workflow-execution-signaled` as `Workflow execution signaled`. */
export function eventLabel(type: string): string {
  const words = type.replace(/-/g, ' ');
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
}

/** `waiting-to-fire` and `scheduled` as `waiting to fire` and `scheduled`. */
export const stateLabel = (state: string) => state.replace(/-/g, ' ');

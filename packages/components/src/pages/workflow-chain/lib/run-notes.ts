// The sentences under a run on the rail. Each one says something the response established.
import type { ChainRun } from './chain-model.js';

/** How far the trace read this run, and what closed it. */
export function historyNote(
  run: ChainRun,
  traceRead: boolean,
): string | undefined {
  if (run.history === 'unavailable')
    return 'History aged out of retention, so how this run ended is not known';
  if (run.history === 'not-inspected')
    return traceRead
      ? 'Not inspected: the trace stopped before this run'
      : 'Not inspected: the trace could not be read';
  if (run.history === 'partial')
    return `History partial: ${run.inspectedEvents ?? 0} of ${run.events ?? 'more'} events inspected`;
  if (run.next !== undefined) {
    return run.next.observedIn.runId === run.runId
      ? `Closed by Event ${run.next.eventId}, which named the next run`
      : `Followed by the next run, whose Event ${run.next.eventId} names this one`;
  }
  if (run.status === 'running') return 'Still open';
  return run.events === undefined ? undefined : `Closed by Event ${run.events}`;
}

/** What is known about the build when the run has none to show. */
export function buildNote(run: ChainRun): string | undefined {
  switch (run.build.kind) {
    case 'no-workflow-task':
      return 'Build not known yet: this run has not completed a workflow task';
    case 'aged-out':
      return 'Build not known: its History is gone, so where the build changed is not known either';
    case 'unreadable':
      return `Build not known: the run could not be described (${run.build.code})`;
    default:
      return undefined;
  }
}

// The sentences under a run on the rail. Each one says something the response established.
import type { ChainRun } from './chain-model.js';

/** How far the trace read this run. */
export function historyNote(
  run: ChainRun,
  traceRead: boolean,
): string | undefined {
  if (run.history === 'unavailable') return 'History aged out of retention';
  // A trace that could not be read says so once, in its own callout, not under every run.
  if (run.history === 'not-inspected')
    return traceRead
      ? 'Not inspected: the trace stopped before this run'
      : undefined;
  if (run.history === 'partial')
    return `History partial: ${run.inspectedEvents ?? 0} of ${run.events ?? 'more'} events inspected`;
  if (run.status === 'running') return 'Still open';
  // Which Event closed a run is a relation, and the table of relations says it once per edge.
  return undefined;
}

/** What is known about the build when the run has none to show. */
export function buildNote(run: ChainRun): string | undefined {
  switch (run.build.kind) {
    case 'no-workflow-task':
      return 'Build not known yet: this run has not completed a workflow task';
    case 'unreadable':
      return 'Build not known: the run could not be described.';
    default:
      return undefined;
  }
}

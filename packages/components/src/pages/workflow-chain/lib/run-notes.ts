// The sentences under a run on the rail. Each one says something the response established.
import type { ChainRun } from './chain-model.js';

/**
 * What is true of this run alone. How far the trace read, and which runs aged out of retention,
 * are said once by the callouts that count them, not under every run they apply to.
 */
export function historyNote(run: ChainRun): string | undefined {
  return run.status === 'running' ? 'Still open' : undefined;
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

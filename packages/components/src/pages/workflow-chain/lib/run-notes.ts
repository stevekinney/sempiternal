// The sentence under a run on the rail. It says something the response established. How far the
// trace read, which runs aged out of retention and that a run is still open are said once, by the
// callouts and the status badge, not under every run they apply to.
import type { ChainRun } from './chain-model.js';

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

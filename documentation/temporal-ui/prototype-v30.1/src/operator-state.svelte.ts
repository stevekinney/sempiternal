// What the example shows after a reviewed plan was applied, kept for the visit so a page that was closed
// and reopened still tells the truth. A real page reads these from the server; each is also nameable in the
// address (`after_deleted`, `after_stopping`, `after_backfill`) so a link opens the page in that state.
import { deepLink } from './state.svelte';

export const afterApply = $state({
  /** Schedules whose deletion was applied. */
  deletedSchedules: [] as string[],
  /** Batches Temporal was asked to stop, which keep reading as running until Temporal says otherwise. */
  stoppingBatches: [] as string[],
  /** Schedules with a backfill still being applied, and how many of its runs have started. */
  backfills: {} as Record<string, { started: number; total: number }>,
});

/** Reads a `after_*` link parameter on arrival. A page calls it once. */
export function applyAfterLink(page: 'schedules' | 'batches') {
  const parameters = deepLink.parameters;
  if (page === 'schedules') {
    if (parameters.after === 'deleted' && parameters.schedule && !afterApply.deletedSchedules.includes(parameters.schedule)) afterApply.deletedSchedules.push(parameters.schedule);
    if (parameters.after === 'backfill' && parameters.schedule) afterApply.backfills[parameters.schedule] = { started: 4, total: 6 };
  } else if (parameters.after === 'stopping' && parameters.batch && !afterApply.stoppingBatches.includes(parameters.batch)) afterApply.stoppingBatches.push(parameters.batch);
}

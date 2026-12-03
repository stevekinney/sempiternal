/**
 * The jobs this tab asked to stop. Temporal still reports such a job as running until it applies
 * the request, so the list and the job's own page both say `Stopping` for it, in the one place that
 * remembers. It is the tab's memory, not Temporal's: a reload forgets it, and the job reads as
 * Temporal reports it.
 */
const stopped = $state<Record<string, true>>({});

export const stoppingKey = (
  connectionId: string,
  namespace: string,
  jobId: string,
) => JSON.stringify([connectionId, namespace, jobId]);

export const isStopping = (key: string) => stopped[key] === true;
export const markStopping = (key: string) => {
  stopped[key] = true;
};

import { TemporalOperationError } from 'sempiternal-web';
import type { OperationError, OperationTransport } from 'sempiternal-web';
import {
  byAge,
  decidedQuery,
  isWaiting,
  itemOf,
  noArguments,
  statusWord,
  waitingQuery,
  type DomainItem,
} from '../lib/domain-items.js';
import {
  queryWorkflow,
  searchWorkflows,
  type WorkflowSummary,
} from '../operations.js';

/** How many runs are asked at once, and how many of each list one read asks for. */
const concurrency = 4;
export const pageSize = 25;

export type ItemsState =
  | { state: 'loading' }
  | { state: 'failed'; error: OperationError }
  | {
      state: 'ready';
      waiting: DomainItem[];
      decided: DomainItem[];
      observedAt: number;
    };

const errorOf = (cause: unknown): OperationError =>
  cause instanceof TemporalOperationError
    ? cause.detail
    : {
        code: 'INTERNAL',
        operationId: 'workflow.search',
        message: 'The request could not be completed.',
        retry: 'unknown',
        outcome: 'not-dispatched',
      };

/**
 * The runs of one workflow type: `workflow.search` names the open ones and the closed ones, and
 * `workflow.query` reads each run's decision with the contract's query. A run whose query could
 * not be read is still listed and says so. A read again keeps the lists it had until the new ones
 * arrive, so a live update never blanks the page.
 */
export function createDomainItems(options: {
  transport: () => OperationTransport;
  namespace: () => string | undefined;
  workflowType: () => string;
  query: () => string | undefined;
}) {
  let state = $state.raw<ItemsState>({ state: 'loading' });
  let controller: AbortController | undefined;
  let generation = 0;

  let loadedFor: string | undefined;
  async function load(): Promise<void> {
    const namespace = options.namespace();
    const workflowType = options.workflowType();
    // Another workflow type is another page: its lists are not drawn while they are read.
    const key = JSON.stringify([namespace, workflowType]);
    if (loadedFor !== key) {
      loadedFor = key;
      state = { state: 'loading' };
    }
    const queryName = options.query();
    controller?.abort();
    const mine = ++generation;
    const mineController = new AbortController();
    controller = mineController;
    const { signal } = mineController;
    if (namespace === undefined || queryName === undefined) return;
    const transport = options.transport();
    try {
      const search = (query: string) =>
        transport.execute(
          searchWorkflows,
          { criteria: { namespace, query }, pageSize },
          { signal },
        );
      const [open, closed] = await Promise.all([
        search(waitingQuery(workflowType)),
        search(decidedQuery(workflowType)),
      ]);
      const runs: { run: WorkflowSummary; closed: boolean }[] = [
        ...open.entries.map((run) => ({ run, closed: false })),
        ...closed.entries.map((run) => ({ run, closed: true })),
      ];
      const items = Array.from<DomainItem | undefined>({ length: runs.length });
      let next = 0;
      const lane = async () => {
        for (;;) {
          const index = next++;
          const entry = runs[index];
          if (entry === undefined) return;
          const { run } = entry;
          const closeTime =
            run.closeTime === undefined
              ? undefined
              : Number(run.closeTime.seconds) * 1000;
          const startTime =
            run.startTime === undefined
              ? undefined
              : Number(run.startTime.seconds) * 1000;
          let answer;
          try {
            answer = (
              await transport.execute(
                queryWorkflow,
                {
                  execution: run.execution,
                  name: queryName,
                  arguments: noArguments,
                },
                { signal },
              )
            ).result;
          } catch {
            if (signal.aborted) return;
          }
          items[index] = itemOf(run.execution, answer, {
            closed: entry.closed,
            status: statusWord(run.status),
            closeTime,
            startTime,
          });
        }
      };
      await Promise.all(
        Array.from({ length: Math.min(concurrency, runs.length) }, lane),
      );
      if (mine !== generation || signal.aborted) return;
      const read = items.filter(
        (item): item is DomainItem => item !== undefined,
      );
      const waiting = read.filter(isWaiting).sort(byAge);
      const decided = read
        .filter((item) => !isWaiting(item))
        .sort((left, right) => (right.decidedAt ?? 0) - (left.decidedAt ?? 0));
      state = { state: 'ready', waiting, decided, observedAt: Date.now() };
    } catch (cause) {
      if (signal.aborted || mine !== generation) return;
      // A read that failed after lists were drawn leaves them; the first read says it failed.
      if (state.state !== 'ready')
        state = { state: 'failed', error: errorOf(cause) };
    }
  }

  return {
    get state() {
      return state;
    },
    load,
    dispose() {
      generation += 1;
      controller?.abort();
    },
  };
}

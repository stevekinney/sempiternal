import { TemporalOperationError } from 'sempiternal-web';
import type { OperationError, OperationTransport } from 'sempiternal-web';
import {
  orderedRows,
  type Detail,
  type WorkerRow,
} from '../lib/worker-rows.js';
import {
  describeWorker,
  listWorkers,
  type WorkerSummary,
} from '../operations.js';

export type InventoryStatus = 'idle' | 'loading' | 'ready' | 'failed';

/** How many workers one page of the registry holds; a load reads two pages, and each continuation one. */
export const pageSize = 50;
export const maximumPages = 2;
const concurrency = 6;

const failure = (cause: unknown): OperationError =>
  cause instanceof TemporalOperationError
    ? cause.detail
    : {
        code: 'INTERNAL',
        operationId: listWorkers.descriptor.id,
        message: 'The request could not be completed.',
        retry: 'unknown',
        outcome: 'not-dispatched',
      };

/**
 * The workers of a namespace: `worker.list` for the registry, then `worker.describe` for each worker
 * it names, because the heartbeat, the slots and the host's CPU and memory are in the description
 * only. The workers are drawn once every description has answered or failed, so a worker whose
 * heartbeat stopped is first from the start and no row moves when a description arrives.
 */
export function createWorkerInventory(options: {
  transport: () => OperationTransport;
  namespace: () => string | undefined;
}) {
  let rows = $state.raw<WorkerRow[]>([]);
  let status = $state<InventoryStatus>('idle');
  let error = $state.raw<OperationError | undefined>();
  /** The registry's cursor for the page after the last one read; absent when it has no more. */
  let cursor = $state<string | undefined>();
  let loadingMore = $state(false);
  let moreError = $state.raw<OperationError | undefined>();
  let controller: AbortController | undefined;
  let generation = 0;
  // Every worker read so far, once each, in the order the registry listed them.
  let entries: { summary: WorkerSummary; detail: Detail }[] = [];

  /** Describe each listed worker, a few at a time; one that cannot be described still lists. */
  async function describeAll(
    namespace: string,
    listed: readonly WorkerSummary[],
    signal: AbortSignal,
  ): Promise<Detail[]> {
    const details: Detail[] = Array.from({ length: listed.length }, () => ({
      kind: 'none' as const,
    }));
    let next = 0;
    const lane = async () => {
      for (;;) {
        const index = next++;
        const summary = listed[index];
        if (summary === undefined) return;
        try {
          details[index] = {
            kind: 'read',
            description: await options
              .transport()
              .execute(
                describeWorker,
                { namespace, workerInstanceKey: summary.workerInstanceKey },
                { signal },
              ),
          };
        } catch (cause) {
          if (signal.aborted) return;
          details[index] = { kind: 'failed', error: failure(cause) };
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, listed.length) }, lane),
    );
    return details;
  }

  const draw = () => {
    rows = orderedRows(entries, Date.now());
  };

  async function load(): Promise<void> {
    const namespace = options.namespace();
    if (namespace === undefined) return;
    controller?.abort();
    const mine = ++generation;
    const mineController = new AbortController();
    controller = mineController;
    const { signal } = mineController;
    status = 'loading';
    error = undefined;
    moreError = undefined;
    loadingMore = false;
    cursor = undefined;
    try {
      const listed: WorkerSummary[] = [];
      const seen = new Set<string>();
      let next: string | undefined;
      for (let pages = 1; ; pages += 1) {
        const page = await options.transport().execute(
          listWorkers,
          {
            namespace,
            pageSize,
            ...(next === undefined ? {} : { cursor: next }),
          },
          { signal },
        );
        for (const summary of page.entries) {
          if (seen.has(summary.workerInstanceKey)) continue;
          seen.add(summary.workerInstanceKey);
          listed.push(summary);
        }
        next = page.cursor;
        if (next === undefined || pages >= maximumPages) break;
      }
      const details = await describeAll(namespace, listed, signal);
      if (mine !== generation) return;
      entries = listed.map((summary, index) => ({
        summary,
        detail: details[index] ?? { kind: 'none' },
      }));
      cursor = next;
      draw();
      status = 'ready';
    } catch (cause) {
      if (mine !== generation) return;
      const detail = failure(cause);
      if (detail.code === 'CANCELED') return;
      error = detail;
      entries = [];
      rows = [];
      status = 'failed';
    }
  }

  /**
   * Read the registry's next page and add its workers to the ones already loaded. A page that
   * fails leaves the loaded workers where they are, keeps the cursor, and says why, so asking
   * again retries the same page. A worker the registry lists again is kept once.
   */
  async function loadMore(): Promise<void> {
    const namespace = options.namespace();
    const next = cursor;
    if (
      namespace === undefined ||
      next === undefined ||
      loadingMore ||
      status !== 'ready'
    )
      return;
    const mine = generation;
    const { signal } = controller ?? new AbortController();
    loadingMore = true;
    moreError = undefined;
    try {
      const page = await options
        .transport()
        .execute(
          listWorkers,
          { namespace, pageSize, cursor: next },
          { signal },
        );
      const known = new Set(
        entries.map((entry) => entry.summary.workerInstanceKey),
      );
      const fresh: WorkerSummary[] = [];
      for (const summary of page.entries) {
        if (known.has(summary.workerInstanceKey)) continue;
        known.add(summary.workerInstanceKey);
        fresh.push(summary);
      }
      const details = await describeAll(namespace, fresh, signal);
      if (mine !== generation) return;
      entries = [
        ...entries,
        ...fresh.map((summary, index) => ({
          summary,
          detail: details[index] ?? { kind: 'none' as const },
        })),
      ];
      cursor = page.cursor;
      draw();
    } catch (cause) {
      if (mine !== generation) return;
      const detail = failure(cause);
      if (detail.code === 'CANCELED') return;
      moreError = detail;
    } finally {
      if (mine === generation) loadingMore = false;
    }
  }

  return {
    get rows() {
      return rows;
    },
    get status() {
      return status;
    },
    get error() {
      return error;
    },
    /** Whether the registry has workers beyond the ones loaded. */
    get hasMore() {
      return cursor !== undefined;
    },
    get loadingMore() {
      return loadingMore;
    },
    get moreError() {
      return moreError;
    },
    load,
    loadMore,
    dispose() {
      generation += 1;
      controller?.abort();
    },
  };
}

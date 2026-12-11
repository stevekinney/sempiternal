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

/** How many workers one load reads and describes: two pages of the registry. */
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
  let truncated = $state(false);
  let controller: AbortController | undefined;
  let generation = 0;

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
    truncated = false;
    try {
      const listed: WorkerSummary[] = [];
      let cursor: string | undefined;
      for (let pages = 1; ; pages += 1) {
        const page = await options.transport().execute(
          listWorkers,
          {
            namespace,
            pageSize,
            ...(cursor === undefined ? {} : { cursor }),
          },
          { signal },
        );
        listed.push(...page.entries);
        if (page.cursor === undefined) break;
        if (pages >= maximumPages) {
          truncated = true;
          break;
        }
        cursor = page.cursor;
      }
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
      if (mine !== generation) return;
      rows = orderedRows(
        listed.map((summary, index) => ({
          summary,
          detail: details[index] ?? { kind: 'none' },
        })),
        Date.now(),
      );
      status = 'ready';
    } catch (cause) {
      if (mine !== generation) return;
      const detail = failure(cause);
      if (detail.code === 'CANCELED') return;
      error = detail;
      rows = [];
      status = 'failed';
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
    get truncated() {
      return truncated;
    },
    load,
    dispose() {
      generation += 1;
      controller?.abort();
    },
  };
}

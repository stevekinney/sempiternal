import { TemporalOperationError } from 'sempiternal-web';
import type { OperationTransport } from 'sempiternal-web';
import type { Count } from '../lib/deployment-facts.js';
import { countWorkflows } from '../operations.js';

/** How many counts are read at once, so a deployment of many versions does not flood Visibility. */
const concurrency = 4;

export type CountQuery = { key: string; query: string };

/**
 * Counts from Visibility (`workflow.count`), one per query, read a few at a time. Each answers on
 * its own, so a count that failed says so and the others still show: a count that could not be read
 * is never drawn as zero. Visibility can lag the server by a few seconds, which the pages say.
 */
export function createQueryCounts(options: {
  transport: () => OperationTransport;
  namespace: () => string | undefined;
  queries: () => CountQuery[];
}) {
  let counts = $state.raw<Record<string, Count>>({});
  let controller: AbortController | undefined;
  let generation = 0;

  async function load(): Promise<void> {
    const namespace = options.namespace();
    const queries = options.queries();
    controller?.abort();
    const mine = ++generation;
    const mineController = new AbortController();
    controller = mineController;
    const { signal } = mineController;
    if (namespace === undefined || queries.length === 0) {
      counts = {};
      return;
    }
    // A count already read stays until its new answer arrives, so a read again never blanks it.
    const previous = counts;
    counts = Object.fromEntries(
      queries.map(({ key }) => [
        key,
        previous[key]?.state === 'ready'
          ? previous[key]
          : ({ state: 'loading' } as Count),
      ]),
    );
    let next = 0;
    const lane = async () => {
      for (;;) {
        const entry = queries[next++];
        if (entry === undefined) return;
        let answer: Count;
        try {
          const result = await options
            .transport()
            .execute(
              countWorkflows,
              { criteria: { namespace, query: entry.query } },
              { signal },
            );
          answer = { state: 'ready', value: Number(result.count) };
        } catch (cause) {
          if (signal.aborted) return;
          answer = {
            state: 'failed',
            code:
              cause instanceof TemporalOperationError
                ? cause.detail.code
                : 'INTERNAL',
          };
        }
        if (mine !== generation) return;
        counts = { ...counts, [entry.key]: answer };
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, queries.length) }, lane),
    );
  }

  return {
    get counts() {
      return counts;
    },
    load,
    dispose() {
      generation += 1;
      controller?.abort();
    },
  };
}

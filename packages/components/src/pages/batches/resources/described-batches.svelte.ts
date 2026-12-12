import { TemporalOperationError } from 'sempiternal-web';
import type { OperationError, OperationTransport } from 'sempiternal-web';
import { describeBatch, type BatchDescription } from '../operations.js';

export type Reading =
  | { status: 'loading' }
  | { status: 'ready'; description: BatchDescription }
  | { status: 'failed'; error: OperationError };

/** The most jobs the list describes, so the fan-out stays bounded; a job past it shows what the list knows. */
export const describeLimit = 25;
const concurrency = 4;

const failure = (cause: unknown, jobId: string): OperationError =>
  cause instanceof TemporalOperationError
    ? cause.detail
    : {
        code: 'INTERNAL',
        operationId: describeBatch.descriptor.id,
        message: `Batch ${jobId} could not be described.`,
        retry: 'unknown',
        outcome: 'not-dispatched',
      };

/**
 * `batch.describe` for the jobs of a listing, because the listing names a job and its state but
 * not how far it has got or what it does. Each read is its own: one that fails leaves the others.
 */
export function createDescribedBatches() {
  let readings = $state.raw<Record<string, Reading>>({});
  let controller: AbortController | undefined;

  async function read(options: {
    transport: OperationTransport;
    namespace: string;
    jobIds: readonly string[];
  }): Promise<void> {
    controller?.abort();
    const mine = new AbortController();
    controller = mine;
    const wanted = options.jobIds.slice(0, describeLimit);
    // A job already read keeps its reading while the list is read again; a new one starts loading.
    readings = Object.fromEntries(
      wanted.map((jobId) => [
        jobId,
        readings[jobId] ?? ({ status: 'loading' } as Reading),
      ]),
    );
    const queue = [...wanted];
    const worker = async () => {
      for (
        let jobId = queue.shift();
        jobId !== undefined;
        jobId = queue.shift()
      ) {
        const id = jobId;
        try {
          const description = await options.transport.execute(
            describeBatch,
            { namespace: options.namespace, jobId: id },
            { signal: mine.signal },
          );
          if (mine.signal.aborted) return;
          readings = { ...readings, [id]: { status: 'ready', description } };
        } catch (cause) {
          if (mine.signal.aborted) return;
          readings = {
            ...readings,
            [id]: { status: 'failed', error: failure(cause, id) },
          };
        }
      }
    };
    await Promise.all(
      Array.from({ length: Math.min(concurrency, wanted.length) }, worker),
    );
  }

  return {
    get(jobId: string): Reading | undefined {
      return readings[jobId];
    },
    read,
    dispose() {
      controller?.abort();
    },
  };
}

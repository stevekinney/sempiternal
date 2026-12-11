import { TemporalOperationError } from 'sempiternal-web';
import type { OperationError, OperationTransport } from 'sempiternal-web';
import { operationResult, type OperationResult } from '../operations.js';

export type CompletedResult = Extract<OperationResult, { state: 'completed' }>;
export type ResultState =
  /** Nothing is being read: the page has no namespace or the run is not known yet. */
  | { phase: 'idle' }
  /** The result has not arrived. `reads` counts the answers that said it is still pending. */
  | { phase: 'waiting'; reads: number }
  | { phase: 'completed'; result: CompletedResult }
  | { phase: 'failed'; error: OperationError };

/** The wire error behind any failure of a read. */
function errorOf(cause: unknown): OperationError {
  if (cause instanceof TemporalOperationError) return cause.detail;
  return {
    code: 'INTERNAL',
    operationId: operationResult.descriptor.id,
    message: 'The result could not be read.',
    retry: 'unknown',
    outcome: 'not-dispatched',
  };
}

function pause(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, milliseconds);
    signal.addEventListener('abort', finish, { once: true });
  });
}

/**
 * Watches `standalone-nexus.result` until it completes. Each read is a long poll that answers
 * `pending` when the server's wait elapses, so the next read follows after a pause: a server that
 * answers `pending` at once is read about every `gapMilliseconds`, never in a tight loop. Stopping
 * aborts the read in flight, and a failed read ends the watch because reading it again is the
 * person's choice.
 */
export function createResultPoll(gapMilliseconds = 5_000) {
  let state = $state.raw<ResultState>({ phase: 'idle' });
  return {
    get state() {
      return state;
    },
    /** Starts watching one run and returns the function that stops it. */
    watch(options: {
      transport: OperationTransport;
      namespace: string;
      operationId: string;
      runId: string;
      /** Called after each answer that says the result is still pending. */
      onPending?: () => void;
      /** Called once, when the result has arrived. */
      onCompleted?: () => void;
    }): () => void {
      const controller = new AbortController();
      const { signal } = controller;
      state = { phase: 'waiting', reads: 0 };
      void (async () => {
        let reads = 0;
        while (!signal.aborted) {
          try {
            const answer = await options.transport.execute(
              operationResult,
              {
                namespace: options.namespace,
                operationId: options.operationId,
                runId: options.runId,
              },
              { signal },
            );
            if (signal.aborted) return;
            if (answer.state === 'completed') {
              state = { phase: 'completed', result: answer };
              options.onCompleted?.();
              return;
            }
            reads += 1;
            state = { phase: 'waiting', reads };
            options.onPending?.();
            await pause(gapMilliseconds, signal);
          } catch (cause) {
            if (signal.aborted) return;
            state = { phase: 'failed', error: errorOf(cause) };
            return;
          }
        }
      })();
      return () => controller.abort();
    },
  };
}

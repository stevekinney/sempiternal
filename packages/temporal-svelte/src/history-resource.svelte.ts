import { untrack } from 'svelte';
import {
  appendHistory,
  canceled,
  emptyHistory,
  referenceKey,
  TemporalOperationError,
  workflowOperations,
} from 'temporal-integration';
import type {
  HistoryIndex,
  OperationError,
  OperationTransport,
  WorkflowExecution,
} from 'temporal-integration';
import {
  createReadController,
  isAuthorizationFailure,
  resourceError,
} from './read-resource.svelte.js';
import type { ResourceResult } from './read-resource.svelte.js';

type Source = { execution: WorkflowExecution; transport: OperationTransport };
type Connection =
  'idle' | 'connecting' | 'following' | 'closed' | 'gap' | 'error';

function waitForRetry(signal: AbortSignal, delay: number) {
  return new Promise<void>((resolve) => {
    const timer = setTimeout(finish, delay);
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    }
    signal.addEventListener('abort', finish, { once: true });
  });
}

/** Finite history owns a bounded snapshot. A separately requested long poll processes every page. */
export function createHistoryResource(options: {
  transport: () => OperationTransport;
  readExecution: () => WorkflowExecution;
  retention?: number;
  pageSize?: number;
  initial?: ResourceResult<HistoryIndex>;
}) {
  const source = () => ({
    execution: options.readExecution(),
    transport: options.transport(),
  });
  const key = ({ execution, transport }: Source) =>
    JSON.stringify([
      transport.context.authorizationKey,
      referenceKey(execution),
    ]);
  const retention = options.retention ?? 2000;
  let state = $state<Connection>('idle');
  let connectionError = $state.raw<OperationError>();
  let pageError = $state.raw<OperationError>();
  let pageAbort: AbortController | undefined;
  let observer: { key: string; abort: AbortController } | undefined;
  let watcher: (() => void) | undefined;
  let leases = 0;
  let disposed = false;

  const controller = createReadController({
    operationId: workflowOperations.history.descriptor.id,
    readInput: source,
    key,
    scopeKey: key,
    initial: options.initial,
    shouldReadAutomatically: (input) => observer?.key !== key(input),
    async read({ transport, execution }, signal) {
      disconnect();
      stopPage();
      connectionError = undefined;
      pageError = undefined;
      const page = await transport.execute(
        workflowOperations.history,
        { execution, pageSize: options.pageSize },
        { signal },
      );
      return appendHistory(emptyHistory(execution), page, retention);
    },
  });
  const resource = controller.resource;

  function disconnect() {
    observer?.abort.abort();
    observer = undefined;
    state = 'idle';
  }

  function stopPage() {
    pageAbort?.abort();
    pageAbort = undefined;
  }

  async function loadMore() {
    if (disposed) throw canceled(workflowOperations.history.descriptor.id);
    const snapshot = resource.result;
    if (
      pageAbort ||
      observer ||
      !snapshot?.data.cursor ||
      resource.isRefreshing
    )
      return;
    const active = untrack(source);
    const expectedKey = key(active);
    if (snapshot.key !== expectedKey) return;
    const generation = controller.generation;
    const abort = new AbortController();
    const current = () =>
      !abort.signal.aborted &&
      generation === controller.generation &&
      expectedKey === key(untrack(source));
    pageAbort = abort;
    pageError = undefined;
    try {
      const page = await active.transport.execute(
        workflowOperations.history,
        {
          execution: active.execution,
          pageSize: options.pageSize,
          cursor: snapshot.data.cursor,
        },
        { signal: abort.signal },
      );
      if (!current()) throw canceled(workflowOperations.history.descriptor.id);
      if (page.cursor === snapshot.data.cursor)
        throw new Error('History cursor did not advance');
      controller.replace(
        appendHistory(snapshot.data, page, retention),
        expectedKey,
        generation,
      );
    } catch (cause) {
      if (!current()) throw canceled(workflowOperations.history.descriptor.id);
      const error = resourceError(
        workflowOperations.history.descriptor.id,
        cause,
      );
      if (isAuthorizationFailure(error))
        controller.discard(expectedKey, generation);
      if (error.code !== 'CANCELED') pageError = error;
      throw new TemporalOperationError(error, { cause });
    } finally {
      if (pageAbort === abort) pageAbort = undefined;
    }
  }

  async function connect() {
    if (disposed || typeof window === 'undefined' || observer) return;
    const active = untrack(source);
    controller.synchronize(active);
    let history = resource.result?.data ?? emptyHistory(active.execution);
    if (history.gaps.length) {
      state = 'gap';
      return;
    }
    controller.stopRead();
    stopPage();
    const expectedKey = key(active);
    const generation = controller.generation;
    const abort = new AbortController();
    observer = { key: expectedKey, abort };
    const current = () =>
      !disposed &&
      !abort.signal.aborted &&
      expectedKey === key(untrack(source));
    state = 'connecting';
    connectionError = undefined;
    let cursor = history.cursor;
    let retryDelay = 100;
    try {
      while (current()) {
        try {
          const page = await active.transport.execute(
            workflowOperations.followHistory,
            { execution: active.execution, cursor, pageSize: options.pageSize },
            { signal: abort.signal },
          );
          if (!current()) break;
          history = appendHistory(history, page, retention);
          controller.replace(history, expectedKey, generation);
          if (history.gaps.length) {
            state = 'gap';
            break;
          }
          state = 'following';
          cursor = page.cursor;
          retryDelay = 100;
          if (!cursor) {
            state = 'closed';
            break;
          }
        } catch (cause) {
          if (!current()) break;
          const error = resourceError(
            workflowOperations.followHistory.descriptor.id,
            cause,
          );
          if (
            error.code === 'DEADLINE_EXCEEDED' &&
            error.retry === 'safe-to-retry'
          ) {
            await waitForRetry(abort.signal, retryDelay);
            retryDelay = Math.min(retryDelay * 2, 1000);
            continue;
          }
          connectionError = error;
          state = 'error';
          if (isAuthorizationFailure(error))
            controller.discard(expectedKey, generation);
          throw new TemporalOperationError(error, { cause });
        }
      }
    } finally {
      if (observer?.abort === abort) observer = undefined;
    }
  }

  return {
    read: resource,
    get connectionState() {
      return state;
    },
    get connectionError() {
      return connectionError;
    },
    get paginationError() {
      return pageError;
    },
    loadMore,
    connect,
    disconnect,
    activate() {
      if (disposed || typeof window === 'undefined') return () => {};
      const release = resource.activate();
      if (++leases === 1) {
        let current = key(untrack(source));
        watcher = $effect.root(() => {
          $effect(() => {
            const next = key(source());
            if (next !== current)
              untrack(() => {
                current = next;
                disconnect();
                stopPage();
                pageError = undefined;
                connectionError = undefined;
              });
          });
        });
      }
      let released = false;
      return () => {
        if (released || disposed) return;
        released = true;
        release();
        if (--leases === 0) {
          watcher?.();
          disconnect();
          stopPage();
        }
      };
    },
    dispose() {
      disposed = true;
      watcher?.();
      disconnect();
      stopPage();
      resource.dispose();
    },
  };
}

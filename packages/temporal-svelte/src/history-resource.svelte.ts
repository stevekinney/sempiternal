import { untrack } from 'svelte';
import {
  appendHistory,
  canceled,
  emptyHistory,
  referenceKey,
  TemporalOperationError,
  workflowOperations,
} from 'temporal-web-core';
import type {
  HistoryIndex,
  OperationError,
  OperationTransport,
  WorkflowExecution,
} from 'temporal-web-core';
import { createReadController, resourceError } from './read-resource.svelte.js';
import type { ResourceResult } from './read-resource.svelte.js';

type Source = { execution: WorkflowExecution; transport: OperationTransport };
type Connection = 'idle' | 'connecting' | 'following' | 'closed' | 'error';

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
  let observer: AbortController | undefined;
  let watcher: (() => void) | undefined;
  let leases = 0;
  let disposed = false;

  const controller = createReadController({
    operationId: workflowOperations.history.descriptor.id,
    readInput: source,
    key,
    scopeKey: key,
    initial: options.initial,
    async read({ transport, execution }, signal) {
      disconnect();
      pageAbort?.abort();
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
    observer?.abort();
    observer = undefined;
    state = 'idle';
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
      if (abort.signal.aborted || expectedKey !== key(untrack(source)))
        throw canceled(workflowOperations.history.descriptor.id);
      if (page.cursor === snapshot.data.cursor)
        throw new Error('History cursor did not advance');
      controller.replace(
        appendHistory(snapshot.data, page, retention),
        expectedKey,
        generation,
      );
    } catch (cause) {
      if (abort.signal.aborted || expectedKey !== key(untrack(source)))
        throw canceled(workflowOperations.history.descriptor.id);
      pageError = resourceError(
        workflowOperations.history.descriptor.id,
        cause,
      );
      throw new TemporalOperationError(pageError, { cause });
    } finally {
      if (pageAbort === abort) pageAbort = undefined;
    }
  }

  async function connect() {
    if (disposed || typeof window === 'undefined' || observer) return;
    const active = untrack(source);
    controller.synchronize(active);
    pageAbort?.abort();
    const expectedKey = key(active);
    const generation = controller.generation;
    const abort = new AbortController();
    observer = abort;
    const current = () =>
      !disposed &&
      !abort.signal.aborted &&
      expectedKey === key(untrack(source));
    state = 'connecting';
    connectionError = undefined;
    let history = resource.result?.data ?? emptyHistory(active.execution);
    let cursor = history.cursor;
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
          state = 'following';
          cursor = page.cursor;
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
          )
            continue;
          connectionError = error;
          state = 'error';
          if (error.code === 'UNAUTHENTICATED' || error.code === 'FORBIDDEN') {
            controller.replace(
              emptyHistory(active.execution),
              expectedKey,
              generation,
            );
          }
          throw new TemporalOperationError(error, { cause });
        }
      }
    } finally {
      if (observer === abort) observer = undefined;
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
                pageAbort?.abort();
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
          pageAbort?.abort();
        }
      };
    },
    dispose() {
      disposed = true;
      watcher?.();
      disconnect();
      pageAbort?.abort();
      resource.dispose();
    },
  };
}

import { untrack } from 'svelte';
import {
  canceled,
  referenceKey,
  TemporalOperationError,
  workflowOperations,
} from 'temporal-integration';
import type {
  OperationError,
  OperationOutput,
  OperationTransport,
  VisibilityCriteria,
  WorkflowExecution,
} from 'temporal-integration';
import {
  createReadController,
  isAuthorizationFailure,
  resourceError,
} from './read-resource.svelte.js';
import type {
  ReadResource,
  ReadResourceOptions,
  ResourceResult,
} from './read-resource.svelte.js';

type SearchPage = OperationOutput<typeof workflowOperations.search>;
export type SearchResult = SearchPage & { criteria: VisibilityCriteria };
export type SearchSource = {
  transport: OperationTransport;
  criteria: VisibilityCriteria;
};

export function workflowSearchKey(
  criteria: VisibilityCriteria,
  scope: OperationTransport['context'],
) {
  return JSON.stringify([
    scope.connectionId,
    scope.authorizationKey,
    criteria.namespace,
    criteria.query,
  ]);
}

export type WorkflowSearchResource = ReadResource<SearchResult> & {
  readonly draftQuery: string;
  readonly criteria: VisibilityCriteria;
  readonly selection: readonly WorkflowExecution[];
  readonly paginationError: OperationError | undefined;
  readonly isLoadingMore: boolean;
  setDraftQuery(query: string): void;
  applyQuery(): Promise<void>;
  setSelected(execution: WorkflowExecution, selected: boolean): void;
  loadMore(): Promise<void>;
};

/** Search with separate draft, committed, and snapshot criteria. */
export function createWorkflowSearchResource(options: {
  transport: () => OperationTransport;
  readCriteria: () => VisibilityCriteria;
  commitCriteria: (criteria: VisibilityCriteria) => void | Promise<void>;
  initial?: ResourceResult<SearchResult>;
  keepPrevious?: boolean;
  pageSize?: number;
  freshness?: ReadResourceOptions<SearchSource, SearchResult>['freshness'];
}): WorkflowSearchResource {
  let draftQuery = $state(untrack(options.readCriteria).query);
  let selection = $state.raw<readonly WorkflowExecution[]>([]);
  let paginationError = $state.raw<OperationError>();
  let loadingMore = $state(false);
  let pager:
    { controller: AbortController; promise: Promise<void> } | undefined;
  let refreshSequence = 0;
  const id = workflowOperations.search.descriptor.id;
  const source = () => ({
    criteria: options.readCriteria(),
    transport: options.transport(),
  });
  const key = ({ criteria, transport }: SearchSource) =>
    workflowSearchKey(criteria, transport.context);
  let selectionKey = $state(key(untrack(source)));

  function stopPage() {
    const current = pager;
    pager = undefined;
    current?.controller.abort();
    loadingMore = false;
  }

  const controller = createReadController({
    operationId: id,
    readInput: source,
    key,
    scopeKey: ({ criteria, transport }) =>
      JSON.stringify([
        transport.context.connectionId,
        transport.context.authorizationKey,
        criteria.namespace,
      ]),
    initial: options.initial,
    keepPrevious: options.keepPrevious,
    freshness: options.freshness,
    onAuthorizationFailure() {
      selection = [];
    },
    read: async ({ transport, criteria }, signal) => {
      refreshSequence++;
      stopPage();
      paginationError = undefined;
      const page = await transport.execute(
        workflowOperations.search,
        { criteria, pageSize: options.pageSize },
        { signal },
      );
      return { ...page, criteria };
    },
  });
  const resource = controller.resource;
  let leases = 0;
  let stop: (() => void) | undefined;
  let disposed = false;
  let committing: { key: string; promise: Promise<void> } | undefined;

  function synchronizeSelection(input: SearchSource) {
    const current = key(input);
    if (selectionKey === current) return;
    selectionKey = current;
    selection = [];
    draftQuery = input.criteria.query;
    paginationError = undefined;
    stopPage();
  }

  function applyQuery() {
    if (disposed) return Promise.reject(canceled(id));
    const original = untrack(source);
    const criteria = { ...original.criteria, query: draftQuery };
    const nextKey = key({ ...original, criteria });
    if (committing?.key === nextKey) return committing.promise;
    if (!committing && nextKey === key(original)) return Promise.resolve();
    const previous = committing?.promise.catch(() => undefined);
    const work = Promise.resolve(previous)
      .then(async () => {
        if (disposed) throw canceled(id);
        const current = untrack(source);
        if (
          current.criteria.namespace !== criteria.namespace ||
          current.transport.context.authorizationKey !==
            original.transport.context.authorizationKey ||
          current.transport.context.connectionId !==
            original.transport.context.connectionId
        )
          throw canceled(id);
        if (key(current) !== nextKey) await options.commitCriteria(criteria);
        if (disposed) throw canceled(id);
        synchronizeSelection(untrack(source));
      })
      .finally(() => {
        if (committing?.promise === work) committing = undefined;
      });
    committing = { key: nextKey, promise: work };
    return work;
  }

  function loadMore(): Promise<void> {
    if (disposed) return Promise.reject(canceled(id));
    const active = untrack(source);
    synchronizeSelection(active);
    if (pager) return pager.promise;
    const snapshot = resource.result;
    const expectedKey = key(active);
    if (
      !snapshot?.data.cursor ||
      snapshot.key !== expectedKey ||
      resource.isRefreshing
    )
      return Promise.resolve();
    const cursor = snapshot.data.cursor;
    const expectedGeneration = controller.generation;
    const sequence = refreshSequence;
    const abort = new AbortController();
    const isCurrent = () =>
      !disposed &&
      !abort.signal.aborted &&
      sequence === refreshSequence &&
      expectedGeneration === controller.generation &&
      expectedKey === key(untrack(source));
    paginationError = undefined;
    loadingMore = true;
    const promise = Promise.resolve().then(async () => {
      try {
        const page = await active.transport.execute(
          workflowOperations.search,
          { criteria: active.criteria, cursor, pageSize: options.pageSize },
          { signal: abort.signal },
        );
        if (!isCurrent()) throw canceled(id);
        if (page.cursor === cursor)
          throw new Error('Visibility cursor did not advance');
        const seen = new Set(
          snapshot.data.entries.map(({ execution }) => referenceKey(execution)),
        );
        const entries = [
          ...snapshot.data.entries,
          ...page.entries.filter(({ execution }) => {
            const key = referenceKey(execution);
            if (seen.has(key)) return false;
            seen.add(key);
            return true;
          }),
        ];
        controller.replace(
          { ...page, criteria: active.criteria, entries },
          expectedKey,
          expectedGeneration,
        );
      } catch (cause) {
        if (!isCurrent()) throw canceled(id);
        const error = resourceError(id, cause);
        if (isAuthorizationFailure(error))
          controller.discard(expectedKey, expectedGeneration);
        if (error.code !== 'CANCELED') paginationError = error;
        throw new TemporalOperationError(error, { cause });
      } finally {
        if (pager?.controller === abort) {
          pager = undefined;
          loadingMore = false;
        }
      }
    });
    pager = { controller: abort, promise };
    return promise;
  }

  return {
    get result() {
      return resource.result;
    },
    get isInitialLoading() {
      return resource.isInitialLoading;
    },
    get isRefreshing() {
      return resource.isRefreshing;
    },
    get isStale() {
      return resource.isStale;
    },
    get isPreviousResult() {
      return resource.isPreviousResult;
    },
    get initialError() {
      return resource.initialError;
    },
    get refreshError() {
      return resource.refreshError;
    },
    get draftQuery() {
      return draftQuery;
    },
    get criteria() {
      return options.readCriteria();
    },
    get selection() {
      return selectionKey === key(untrack(source)) ? selection : [];
    },
    get paginationError() {
      return paginationError;
    },
    get isLoadingMore() {
      return loadingMore;
    },
    setDraftQuery(query) {
      if (!disposed) draftQuery = query;
    },
    applyQuery,
    setSelected(execution, selected) {
      if (disposed) return;
      const input = untrack(source);
      synchronizeSelection(input);
      if (
        execution.namespace !== input.criteria.namespace ||
        execution.connectionId !== input.transport.context.connectionId
      )
        return;
      const executionKey = referenceKey(execution);
      if (
        selected &&
        !selection.some((item) => referenceKey(item) === executionKey)
      )
        selection = [...selection, execution];
      if (!selected)
        selection = selection.filter(
          (item) => referenceKey(item) !== executionKey,
        );
    },
    loadMore,
    refresh() {
      stopPage();
      return resource.refresh();
    },
    invalidate: resource.invalidate,
    activate() {
      if (disposed || typeof window === 'undefined') return () => {};
      const release = resource.activate();
      if (++leases === 1)
        stop = $effect.root(() => {
          $effect(() => {
            const input = source();
            untrack(() => synchronizeSelection(input));
          });
        });
      let released = false;
      return () => {
        if (released || disposed) return;
        released = true;
        release();
        if (--leases === 0) {
          stop?.();
          stopPage();
          stop = undefined;
        }
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      stop?.();
      stopPage();
      selection = [];
      resource.dispose();
    },
  };
}

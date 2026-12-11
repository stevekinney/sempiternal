import { untrack } from 'svelte';
import {
  referenceKey,
  TemporalOperationError,
  type OperationError,
  type OperationTransport,
} from 'sempiternal-web';
import type { TemporalUiScope } from '../../../host/types.js';
import { createGatedRead } from './gated-read.svelte.js';
import { runView, type ViewRunPage } from '../operations.js';

export const pageSize = 25;
/** A view run describes at most this many rows of a page, one exact Run at a time. */
export const enrichmentMaximum = 20;

type Enriched = ViewRunPage['enriched'][number];
type Extra = {
  key: string;
  pages: ViewRunPage[];
  loading: boolean;
  error: OperationError | undefined;
};

const failure = (cause: unknown): OperationError =>
  cause instanceof TemporalOperationError
    ? cause.detail
    : {
        code: 'INTERNAL',
        operationId: runView.descriptor.id,
        message: 'The request could not be completed.',
        retry: 'unknown',
        outcome: 'not-dispatched',
      };

/**
 * A saved view run page by page. The first page is an ordinary scoped read. A continuation sends
 * the first page's `asOf` back with the cursor, because a view whose window moves with the clock
 * must not shift under a next page, and its rows are appended without repeating a run already
 * shown. Each page's exact-Run details are kept by run, so the table can place them on its rows.
 */
export function createViewRun(options: {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
  name: () => string | undefined;
  enrich: () => boolean;
}) {
  const enrichment = () =>
    options.enrich() ? { enrichment: { max: enrichmentMaximum } } : {};
  const first = createGatedRead({
    operation: runView,
    transport: options.transport,
    scope: options.scope,
    readInput: () => ({
      namespace: options.scope().namespace ?? '',
      name: options.name() ?? '',
      pageSize,
      ...enrichment(),
    }),
    enabled: () => options.name() !== undefined,
  });
  let extra = $state.raw<Extra | undefined>();
  let controller: AbortController | undefined;

  /** A continuation belongs to one run of the view: a refresh or a change of view starts over. */
  const pagerKey = () => {
    const page = first.result?.data;
    return page === undefined
      ? undefined
      : JSON.stringify([
          options.scope().connectionId,
          options.scope().namespace,
          page.view.name,
          page.asOf,
          options.enrich(),
        ]);
  };
  const current = $derived.by(() => {
    const key = pagerKey();
    return key !== undefined && extra?.key === key ? extra : undefined;
  });
  const pages = $derived([
    ...(first.result === undefined ? [] : [first.result.data]),
    ...(current?.pages ?? []),
  ]);
  const entries = $derived.by(() => {
    const seen = new Set<string>();
    return pages.flatMap((page) =>
      page.entries.filter((entry) => {
        const key = referenceKey(entry.execution);
        if (seen.has(key)) return false;
        seen.add(key);
        return true;
      }),
    );
  });
  const enriched = $derived.by(() => {
    const byRun = new Map<string, Enriched>();
    for (const page of pages)
      for (const detail of page.enriched)
        byRun.set(referenceKey(detail.execution), detail);
    return byRun;
  });
  const cursor = $derived(pages.at(-1)?.cursor);

  async function loadMore(): Promise<void> {
    const base = first.result?.data;
    const key = untrack(pagerKey);
    if (base === undefined || key === undefined || cursor === undefined) return;
    if (untrack(() => current?.loading)) return;
    controller?.abort();
    const mine = new AbortController();
    controller = mine;
    const previous = untrack(() => current?.pages ?? []);
    extra = { key, pages: previous, loading: true, error: undefined };
    try {
      const page = await options.transport().execute(
        runView,
        {
          namespace: options.scope().namespace ?? '',
          name: base.view.name,
          pageSize,
          cursor,
          asOf: base.asOf,
          ...enrichment(),
        },
        { signal: mine.signal },
      );
      if (mine.signal.aborted) return;
      if (page.cursor === cursor)
        throw new TemporalOperationError({
          code: 'INVALID_RESPONSE',
          operationId: runView.descriptor.id,
          message: 'The view continuation did not advance.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        });
      extra = {
        key,
        pages: [...previous, page],
        loading: false,
        error: undefined,
      };
    } catch (cause) {
      if (mine.signal.aborted) return;
      const detail = failure(cause);
      extra = { key, pages: previous, loading: false, error: detail };
      throw cause;
    }
  }

  return {
    get first() {
      return first;
    },
    get entries() {
      return entries;
    },
    get enriched() {
      return enriched;
    },
    get cursor() {
      return cursor;
    },
    get view() {
      return first.result?.data.view;
    },
    get effectiveQuery() {
      return first.result?.data.effectiveQuery;
    },
    get asOf() {
      return first.result?.data.asOf;
    },
    get loadingMore() {
      return current?.loading === true;
    },
    get paginationError() {
      return current?.error;
    },
    loadMore,
    activate() {
      const release = first.activate();
      return () => {
        controller?.abort();
        release();
      };
    },
  };
}

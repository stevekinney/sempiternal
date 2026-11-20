import { canceled, TemporalOperationError } from 'temporal-integration';
import type { OperationError } from 'temporal-integration';
import type { ReadResource, ResourceResult } from '../read-resource.svelte.js';
import { resourceError } from '../read-resource.svelte.js';

export type LoaderSnapshot<Data> =
  ResourceResult<Data> | { key: string; error: OperationError };

/** Adopt loader data directly and retain the current scoped snapshot on recoverable refresh failure. */
export function createLoaderResource<Data>(
  readSnapshot: () => LoaderSnapshot<Data> | undefined,
  invalidateLoader: () => Promise<void>,
): ReadResource<Data> {
  const id = 'kit.loader';
  let retained = $state.raw<ResourceResult<Data>>();
  let refreshing = $state(false);
  let stale = $state(false);
  let disposed = $state(false);
  let failure = $state.raw<{ key: string; error: OperationError }>();
  let active: Promise<void> | undefined;
  const snapshot = $derived(disposed ? undefined : readSnapshot());
  const visible = $derived(
    snapshot && 'data' in snapshot
      ? snapshot
      : snapshot &&
          'error' in snapshot &&
          !['UNAUTHENTICATED', 'FORBIDDEN'].includes(snapshot.error.code) &&
          retained?.key === snapshot.key
        ? retained
        : undefined,
  );
  const error = $derived(
    snapshot && 'error' in snapshot
      ? snapshot.error
      : snapshot?.key === failure?.key
        ? failure?.error
        : undefined,
  );

  return {
    get result() {
      return visible;
    },
    get isInitialLoading() {
      return refreshing && !visible;
    },
    get isRefreshing() {
      return refreshing && !!visible;
    },
    get isStale() {
      return stale || !!error;
    },
    isPreviousResult: false,
    get initialError() {
      return visible ? undefined : error;
    },
    get refreshError() {
      return visible ? error : undefined;
    },
    refresh() {
      if (disposed) return Promise.reject(canceled(id));
      if (active) return active;
      refreshing = true;
      failure = undefined;
      retained = visible;
      const captured = snapshot?.key;
      const work = Promise.resolve().then(async () => {
        try {
          await invalidateLoader();
          if (disposed || snapshot?.key !== captured) throw canceled(id);
          if (snapshot && 'error' in snapshot)
            throw new TemporalOperationError(snapshot.error);
          stale = false;
        } catch (cause) {
          if (disposed || snapshot?.key !== captured) throw canceled(id);
          const error = resourceError(id, cause);
          if (captured) failure = { key: captured, error };
          throw new TemporalOperationError(error, { cause });
        } finally {
          active = undefined;
          refreshing = false;
        }
      });
      active = work;
      return work;
    },
    invalidate() {
      if (!disposed) stale = true;
    },
    activate: () => () => {},
    dispose() {
      disposed = true;
      retained = undefined;
      failure = undefined;
    },
  };
}

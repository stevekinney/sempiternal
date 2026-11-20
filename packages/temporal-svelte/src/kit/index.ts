import { goto } from '$app/navigation';
import type { VisibilityCriteria } from 'temporal-integration';
import { createReadResource } from '../read-resource.svelte.js';
import type { ResourceResult } from '../read-resource.svelte.js';

export function readVisibilityCriteria(
  url: URL,
  namespace: string,
): VisibilityCriteria {
  return {
    namespace: url.searchParams.get('namespace') ?? namespace,
    query: url.searchParams.get('query') ?? '',
  };
}

/** Use the URL as the committed search state with ordinary Kit navigation. */
export function createVisibilityNavigation(
  readUrl: () => URL,
  defaultNamespace: string,
) {
  return {
    readCriteria: () => readVisibilityCriteria(readUrl(), defaultNamespace),
    async commitCriteria(criteria: VisibilityCriteria) {
      const url = new URL(readUrl());
      if (criteria.namespace === defaultNamespace)
        url.searchParams.delete('namespace');
      else url.searchParams.set('namespace', criteria.namespace);
      if (criteria.query) url.searchParams.set('query', criteria.query);
      else url.searchParams.delete('query');
      await goto(url, { reset: false });
    },
  };
}

export { createLoaderResource } from './loader-resource.svelte.js';
export type { LoaderSnapshot } from './loader-resource.svelte.js';
export { createKitLiveQueryResource } from './live-query-resource.svelte.js';
export type {
  KitLiveQueryStatus,
  KitLiveResume,
  KitLiveSnapshot,
  KitLiveWindow,
} from './live-query-resource.svelte.js';

/** Delegate finite remote reads and refresh to the provided query owner. */
export function createRemoteResource<Input, Data>(options: {
  operationId: string;
  readInput: () => Input;
  key: (input: Input) => string;
  scopeKey: (input: Input) => string;
  query: (input: Input) => PromiseLike<Data> & { refresh(): Promise<void> };
  initial?: ResourceResult<Data>;
}) {
  let current:
    | { key: string; scope: string; query: ReturnType<typeof options.query> }
    | undefined;
  const query = (input: Input) => {
    const key = options.key(input);
    const scope = options.scopeKey(input);
    if (current?.key === key && current.scope === scope) return current.query;
    const selected = options.query(input);
    current = { key, scope, query: selected };
    return selected;
  };
  const state = createReadResource({
    ...options,
    read: async (input) => {
      const selected = query(input);
      await selected.refresh();
      return await selected;
    },
  });
  return {
    resource: state,
    get awaitable() {
      return query(options.readInput());
    },
  };
}

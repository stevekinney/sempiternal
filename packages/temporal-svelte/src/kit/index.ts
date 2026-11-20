import { goto } from '$app/navigation';
import {
  failureSchema,
  successSchema,
  TemporalOperationError,
  unwrapOperationEnvelope,
} from 'temporal-integration';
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

const remoteEnvelope = successSchema.or(failureSchema);

/** Delegate finite reads to Kit, projecting a checked operation envelope into resource state. */
export function createRemoteResource<
  Input,
  Data,
  Query extends PromiseLike<unknown> & { refresh(): Promise<void> },
>(options: {
  operation: {
    descriptor: { id: string };
    output: {
      safeParse(
        value: unknown,
      ): { success: true; data: Data } | { success: false };
    };
  };
  readInput: () => Input;
  key: (input: Input) => string;
  scopeKey: (input: Input) => string;
  query: (input: Input) => Query;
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
    operationId: options.operation.descriptor.id,
    read: async (input) => {
      const selected = query(input);
      await selected.refresh();
      const envelope = remoteEnvelope.safeParse(await selected);
      const result =
        envelope.success &&
        options.operation.output.safeParse(
          unwrapOperationEnvelope(envelope.data),
        );
      if (result && result.success) return result.data;
      throw new TemporalOperationError({
        operationId: options.operation.descriptor.id,
        code: 'INVALID_RESPONSE',
        message: 'The remote query returned invalid operation data.',
        outcome: 'not-dispatched',
        retry: 'do-not-retry',
      });
    },
  });
  return {
    resource: state,
    get awaitable() {
      return query(options.readInput());
    },
  };
}

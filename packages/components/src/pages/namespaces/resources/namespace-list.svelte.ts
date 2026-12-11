import { createReadResource, type ReadResource } from 'temporal-svelte';
import { namespaceOperations, type OperationTransport } from 'sempiternal-web';
import type { TemporalUiScope } from '../../../host/types.js';
import { scopeKeyOf } from '../../../resources/scope-key.js';
import { toNamespaceRows, type NamespaceRow } from '../namespace-rows.js';

export type NamespaceListing = { rows: NamespaceRow[] };

const pageSize = 200;

/**
 * Every namespace of the connection, read as `namespace.list`. The listing follows each cursor
 * until the server says there is no more, so a long list is never cut off. The scope is a
 * connection only: a namespace is a row here, not the scope.
 */
export function createNamespaceListing(options: {
  transport: () => OperationTransport;
  scope: () => TemporalUiScope;
}): ReadResource<NamespaceListing> {
  const scopeKey = () => scopeKeyOf(options.transport(), options.scope());
  return createReadResource<{ scope: string }, NamespaceListing>({
    operationId: namespaceOperations.list.descriptor.id,
    readInput: () => ({ scope: scopeKey() }),
    key: ({ scope }) => JSON.stringify([scope, 'namespace.list']),
    scopeKey: ({ scope }) => scope,
    read: async (_input, signal) => {
      const entries = [];
      let cursor: string | undefined;
      do {
        const page = await options.transport().execute(
          namespaceOperations.list,
          {
            pageSize,
            ...(cursor === undefined ? {} : { cursor }),
          },
          { signal },
        );
        entries.push(...page.entries);
        cursor = page.cursor;
      } while (cursor !== undefined);
      return { rows: toNamespaceRows(entries) };
    },
    freshness: { staleAfterMs: 30_000, focus: true, reconnect: true },
  });
}

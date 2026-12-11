import { createReadResource, type ReadResource } from 'temporal-svelte';
import { namespaceOperations, type OperationTransport } from 'sempiternal-web';

type NamespacePage = { names: string[] };

/** The namespaces of the current connection, read through the gateway as `namespace.list`. */
export function createNamespaceListResource(options: {
  transport: () => OperationTransport;
  connectionId: () => string;
}): ReadResource<NamespacePage> {
  const scopeKey = () =>
    JSON.stringify([
      options.connectionId(),
      options.transport().context.authorizationKey,
    ]);
  return createReadResource<{ connectionId: string }, NamespacePage>({
    operationId: namespaceOperations.list.descriptor.id,
    readInput: () => ({ connectionId: options.connectionId() }),
    key: () => scopeKey(),
    scopeKey: () => scopeKey(),
    read: async (_input, signal) => {
      const page = await options
        .transport()
        .execute(namespaceOperations.list, { pageSize: 200 }, { signal });
      return {
        names: page.entries.map((entry) => entry.namespaceInfo.name).sort(),
      };
    },
    freshness: { staleAfterMs: 30_000, focus: true, reconnect: true },
  });
}

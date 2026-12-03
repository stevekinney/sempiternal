// Where `/` goes. It is not a page: it redirects on the server to the most specific place it can
// be sure of, checking these rules in order.
//
//   1. One connection and one namespace you can open: that namespace. Temporal's own
//      `temporal-system` namespace is on every server, so it does not count.
//   2. A remembered namespace that is still listed on that connection: that namespace.
//   3. One connection otherwise, including when its namespace list fails or is slow: that
//      connection's namespaces.
//   4. Anything else, which is no connection or several: `/connections`, the chooser.
//
// The design's first rule, signed out, is hosted-only. This app runs under local trust, so it has
// no signed-out state and the rule is not built.
//
// The rules decide without a gRPC call whenever they can: with more than one connection there is
// nothing to ask. A namespace list that fails or is slow falls through to the connection's
// namespaces, which says what went wrong in place, never to an error page.

import { routeRegistry } from '../lib/generated/routes.js';
import { buildPath } from '../lib/route-registry.js';

export const connectionsPath = '/connections';

/** Temporal's own namespace, which every server has and which never counts as the only one. */
export const systemNamespace = 'temporal-system';

/** How long the redirect waits for a namespace list before it falls through to the chooser. */
export const listNamespacesTimeoutMs = 3000;

export type RootRedirectOptions = {
  /** The connection ids, which come from reading profiles and make no gRPC call. */
  connectionIds: readonly string[];
  /** The registered namespaces of one connection. May reject; the redirect then falls through. */
  listNamespaces(connectionId: string, signal: AbortSignal): Promise<string[]>;
  /** The namespace last chosen on a connection. */
  rememberedNamespace(connectionId: string): string | undefined;
  timeoutMs?: number;
};

const attention = routeRegistry.find((entry) => entry.id === 'attention');
const namespaces = routeRegistry.find((entry) => entry.id === 'namespaces');

export function connectionNamespacesPath(connectionId: string): string {
  return (
    (namespaces === undefined
      ? undefined
      : buildPath(namespaces, { connectionId })) ?? connectionsPath
  );
}

export function attentionPath(
  connectionId: string,
  namespace: string,
): string | undefined {
  return attention === undefined
    ? undefined
    : buildPath(attention, { connectionId, namespace });
}

export async function rootRedirectTarget(
  options: RootRedirectOptions,
): Promise<string> {
  const [connectionId] = options.connectionIds;
  if (options.connectionIds.length !== 1 || connectionId === undefined)
    return connectionsPath;
  const fallback = connectionNamespacesPath(connectionId);
  let listed: string[];
  const signal = AbortSignal.timeout(
    options.timeoutMs ?? listNamespacesTimeoutMs,
  );
  try {
    listed = await options.listNamespaces(connectionId, signal);
  } catch {
    return fallback;
  }
  const own = listed.filter((name) => name !== systemNamespace);
  const only = own.length === 1 ? own[0] : undefined;
  const remembered = options.rememberedNamespace(connectionId);
  const chosen =
    only ??
    (remembered !== undefined && listed.includes(remembered)
      ? remembered
      : undefined);
  return (
    (chosen === undefined ? undefined : attentionPath(connectionId, chosen)) ??
    fallback
  );
}

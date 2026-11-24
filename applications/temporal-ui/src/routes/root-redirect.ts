// Where `/` goes. It is not a page: it redirects on the server to the most specific place it can
// be sure of, checking these rules in order.
//
//   1. One connection and one namespace you can open: that namespace.
//   2. A remembered namespace that is still listed on that connection: that namespace.
//   3. Anything else: `/connections`, the chooser.
//
// The design's first rule, signed out, is hosted-only. This app runs under local trust, so it has
// no signed-out state and the rule is not built.
//
// The rules decide without a gRPC call whenever they can: with more than one connection there is
// nothing to ask. A namespace list that fails or is slow falls through to the chooser, never to an
// error page.

import { routeRegistry } from '../lib/generated/routes.js';
import { buildPath } from '../lib/route-registry.js';

export const connectionsPath = '/connections';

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
  let namespaces: string[];
  const signal = AbortSignal.timeout(
    options.timeoutMs ?? listNamespacesTimeoutMs,
  );
  try {
    namespaces = await options.listNamespaces(connectionId, signal);
  } catch {
    return connectionsPath;
  }
  const only = namespaces.length === 1 ? namespaces[0] : undefined;
  const remembered = options.rememberedNamespace(connectionId);
  const chosen =
    only ??
    (remembered !== undefined && namespaces.includes(remembered)
      ? remembered
      : undefined);
  return (
    (chosen === undefined ? undefined : attentionPath(connectionId, chosen)) ??
    connectionsPath
  );
}

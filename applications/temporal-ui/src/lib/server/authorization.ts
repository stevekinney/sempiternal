// Local trust: the only place the policy lives, and the replaceable gateway authorization hook.
//
// This differs on purpose from the operator host the CLI and MCP use, which allows exactly one
// namespace: the UI lists namespaces and switches between them, so it allows any namespace on a
// configured connection. It still refuses a resource that names another connection, and it
// refuses the cluster operations unless the profile permits them. A host that wants
// stricter rules passes its own function where `createGatewayHandler` takes `authorization`.

import { historyCompareOperation } from 'sempiternal-web';
import type {
  AuthorizationCheck,
  RequestContext,
} from 'sempiternal-web/server';

/**
 * The one principal of local trust. The gateway puts it on every request and the receipt store is
 * created for it, because the store refuses a request whose principal is not its owner.
 */
export const localTrustPrincipal = 'local';

export type AuthorizationContext = {
  /** The connection this request is for, taken from the URL path. */
  connectionId: string;
  /** What the profile permits beyond namespaces. */
  permitsCluster: boolean;
};

/** Builds the `authorize` function a request context carries. */
export type GatewayAuthorization = (
  context: AuthorizationContext,
) => RequestContext['authorize'];

export const localTrustAuthorization: GatewayAuthorization = ({
  connectionId,
  permitsCluster,
}) => {
  return ({ resource, operation }: AuthorizationCheck) => {
    if (resource.connectionId !== connectionId) return 'forbidden';
    if (operation.id === historyCompareOperation.descriptor.id)
      return 'allowed';
    // Any namespace on this connection is reachable, whether or not the profile names it.
    if ('namespace' in resource) return 'allowed';
    // Connection-wide resources (the namespace list, server health) are reachable on the request's own
    // connection; the cluster operations that change membership also need the profile's permission.
    return operation.family === 'cluster'
      ? permitsCluster
        ? 'allowed'
        : 'forbidden'
      : 'allowed';
  };
};

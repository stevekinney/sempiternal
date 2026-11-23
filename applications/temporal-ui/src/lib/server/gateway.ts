// The gateway: `POST /temporal/<connectionId>`. The connection is selected by the URL path, so the
// handler never reads the request body to pick an executor.
//
// How the envelope's claimed context is checked (read from temporal-web's handler.ts and
// execute.ts, and pinned by a test): the executor compares the claimed `connectionId` and
// `authorizationKey` to the `RequestContext.scope` this module builds from the path and the
// session cookie. Any difference is UNAUTHENTICATED, returned before an operation handler or a
// Temporal client call runs. Commands additionally need a same-origin `Origin` header, which the
// handler enforces against the origin passed here.

import { createHttpHandler } from 'temporal-web/server';
import type { RequestContext } from 'temporal-web/server';
import {
  localTrustAuthorization,
  localTrustPrincipal,
  type GatewayAuthorization,
} from './authorization.js';
import type { ConnectionRegistry } from './connections.js';
import { sessionCookieName } from './session.js';

/** The largest request body the gateway reads: 1 MiB, which the handler rejects as INVALID_INPUT. */
export const maximumRequestBytes = 1_048_576;

export type GatewayOptions = {
  registry: ConnectionRegistry;
  /** The replaceable authorization hook; defaults to local trust. */
  authorization?: GatewayAuthorization;
};

export type GatewayRequest = {
  request: Request;
  connectionId: string;
  /** The public origin the browser used, which the handler compares to `Origin` for commands. */
  origin: string;
  /** The session cookie value, which is the `authorizationKey` of this request's scope. */
  sessionKey: string | undefined;
};

export function createGatewayHandler(options: GatewayOptions) {
  const authorization = options.authorization ?? localTrustAuthorization;
  return async ({
    request,
    connectionId,
    origin,
    sessionKey,
  }: GatewayRequest): Promise<Response> => {
    const connection = await options.registry
      .get(connectionId)
      .catch(() => undefined);
    return createHttpHandler({
      // An unknown connection never reaches an executor: the handler answers UNAUTHENTICATED.
      executor: connection?.executor ?? unreachableExecutor,
      origin,
      maxBodyBytes: maximumRequestBytes,
      authenticate(): RequestContext | undefined {
        if (
          connection === undefined ||
          sessionKey === undefined ||
          sessionKey === ''
        )
          return undefined;
        return {
          principal: localTrustPrincipal,
          scope: { connectionId, authorizationKey: sessionKey },
          authorize: authorization({
            connectionId,
            permitsCluster: connection.settings.cluster,
          }),
        };
      },
    })(request);
  };
}

/** Stands in when no connection matches; `authenticate` has already refused the request. */
const unreachableExecutor = {
  descriptor: () => undefined,
  execute: async () => {
    throw new Error('No connection is open for this request.');
  },
} as unknown as Parameters<typeof createHttpHandler>[0]['executor'];

export { sessionCookieName };

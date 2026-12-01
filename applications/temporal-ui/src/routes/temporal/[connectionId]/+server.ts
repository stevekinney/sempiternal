import type { RequestHandler } from './$types';
import { createGatewayHandler } from '#lib/server/gateway.js';
import { getOidcSignIn } from '#lib/server/oidc/index.js';
import { getConnectionRegistry } from '#lib/server/registry.js';
import { sessionCookieName } from '#lib/server/session.js';

// The connection comes from the path, so choosing an executor never needs the request body.
export const POST: RequestHandler = async (event) => {
  const signIn = await getOidcSignIn();
  return createGatewayHandler({
    registry: getConnectionRegistry(),
    bearerFor: signIn?.bearerFor,
  })({
    request: event.request,
    connectionId: event.params.connectionId,
    origin: event.url.origin,
    sessionKey: event.cookies.get(sessionCookieName),
  });
};

import type { RequestHandler } from './$types';
import { createGatewayHandler } from '#lib/server/gateway.js';
import { getConnectionRegistry } from '#lib/server/registry.js';
import { sessionCookieName } from '#lib/server/session.js';

// The connection comes from the path, so choosing an executor never needs the request body.
export const POST: RequestHandler = (event) =>
  createGatewayHandler({ registry: getConnectionRegistry() })({
    request: event.request,
    connectionId: event.params.connectionId,
    origin: event.url.origin,
    sessionKey: event.cookies.get(sessionCookieName),
  });

import type { RequestHandler } from './$types';
import { appGateway } from '#lib/server/app-gateway.js';
import { sessionCookieName } from '#lib/server/session.js';

// The connection comes from the path, so choosing an executor never needs the request body.
export const POST: RequestHandler = async (event) => {
  return (await appGateway())({
    request: event.request,
    connectionId: event.params.connectionId,
    origin: event.url.origin,
    sessionKey: event.cookies.get(sessionCookieName),
  });
};

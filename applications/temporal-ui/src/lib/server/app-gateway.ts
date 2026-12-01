import { createGatewayHandler } from './gateway.js';
import { getOidcSignIn } from './oidc/index.js';
import { getConnectionRegistry } from './registry.js';

/**
 * The application's gateway: the configured connections, and the signed-in session's bearer on every
 * call when sign-in is configured. The browser's gateway route and the server's own reads (the root
 * redirect's namespace lookup) both use it, so a server read sees exactly what the person would.
 */
export async function appGateway() {
  const signIn = await getOidcSignIn();
  return createGatewayHandler({
    registry: getConnectionRegistry(),
    bearerFor: signIn?.bearerFor,
  });
}

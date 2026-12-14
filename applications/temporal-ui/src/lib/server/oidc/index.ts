// The app's OIDC sign-in, configured from `TEMPORAL_UI_OIDC_CONFIG` (set by the CLI launcher from
// `--ui-oidc-config` or `--oidc-config`) and loaded once. Without that variable the app runs under
// local trust and every function here reports that no sign-in is configured.

import { loadOidcConfiguration, publicOrigin } from './configuration.js';
import { createOidcSignIn, type OidcSignIn } from './sign-in.js';

export const oidcConfigurationVariable = 'TEMPORAL_UI_OIDC_CONFIG';
/** Binds a started sign-in to the browser that started it. */
export const stateCookieName = 'temporal-ui-oidc-state';

let current: Promise<OidcSignIn | undefined> | undefined;

/**
 * Where browsers reach the application, which the sign-in callback must be on: `ORIGIN`, the same
 * setting SvelteKit builds each request's URL from, or the loopback address on `PORT` without it.
 */
function applicationOrigin(environment: NodeJS.ProcessEnv): string {
  const origin = environment.ORIGIN;
  if (origin !== undefined && origin !== '') {
    if (publicOrigin(origin) === undefined)
      throw new Error(
        `${oidcConfigurationVariable} needs ORIGIN to be an https origin, or http on a loopback address, with no path. ORIGIN is ${origin}.`,
      );
    return origin;
  }
  const port = Number(environment.PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535)
    throw new Error(
      `${oidcConfigurationVariable} needs ORIGIN, or PORT, the port the application listens on, to check the callback.`,
    );
  return `http://127.0.0.1:${port}`;
}

export function getOidcSignIn(
  environment: NodeJS.ProcessEnv = process.env,
): Promise<OidcSignIn | undefined> {
  current ??= (async () => {
    const path = environment[oidcConfigurationVariable];
    if (path === undefined || path === '') return undefined;
    return createOidcSignIn(
      await loadOidcConfiguration(path, applicationOrigin(environment)),
    );
  })();
  return current;
}

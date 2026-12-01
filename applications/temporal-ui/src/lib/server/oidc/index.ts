// The app's OIDC sign-in, configured from `TEMPORAL_UI_OIDC_CONFIG` (set by the CLI launcher from
// `--ui-oidc-config` or `--oidc-config`) and loaded once. Without that variable the app runs under
// local trust and every function here reports that no sign-in is configured.

import { loadOidcConfiguration } from './configuration.js';
import { createOidcSignIn, type OidcSignIn } from './sign-in.js';

export const oidcConfigurationVariable = 'TEMPORAL_UI_OIDC_CONFIG';
/** Binds a started sign-in to the browser that started it. */
export const stateCookieName = 'temporal-ui-oidc-state';

let current: Promise<OidcSignIn | undefined> | undefined;

export function getOidcSignIn(
  environment: NodeJS.ProcessEnv = process.env,
): Promise<OidcSignIn | undefined> {
  current ??= (async () => {
    const path = environment[oidcConfigurationVariable];
    if (path === undefined || path === '') return undefined;
    const port = Number(environment.PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error(
        `${oidcConfigurationVariable} needs PORT, the port the app listens on, to check the callback.`,
      );
    return createOidcSignIn(await loadOidcConfiguration(path, port));
  })();
  return current;
}

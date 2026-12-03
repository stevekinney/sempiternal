import type { LayoutServerLoad } from './$types';
import { rememberNamespace } from '#lib/server/last-namespace.js';
import { listProfiles } from '#lib/server/profiles.js';
import { ensureSession } from '#lib/server/session.js';

export const load: LayoutServerLoad = async ({ cookies, params, url }) => {
  const { connectionId, namespace } = params as {
    connectionId?: string;
    namespace?: string;
  };
  if (connectionId !== undefined && namespace !== undefined) {
    rememberNamespace(cookies, connectionId, namespace, url);
  }
  return {
    profiles: await listProfiles(),
    authorizationKey: ensureSession(cookies, url),
  };
};

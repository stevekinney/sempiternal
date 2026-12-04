import { error } from '@sveltejs/kit';
import type { LayoutServerLoad } from './$types';
import { rememberNamespace } from '#lib/server/last-namespace.js';

/**
 * A connection id that names no profile has nothing to read: the gateway refuses every call on it,
 * and a page would show that refusal as a missing grant. So the path is not found, as an unknown
 * path is. A profile that failed to load is still a connection, so only the id is compared.
 */
export const load: LayoutServerLoad = async ({
  cookies,
  params,
  parent,
  url,
}) => {
  const { profiles } = await parent();
  if (!profiles.some((profile) => profile.id === params.connectionId))
    error(404, `No connection named "${params.connectionId}"`);
  const { namespace } = params as { namespace?: string };
  if (namespace !== undefined)
    rememberNamespace(cookies, params.connectionId, namespace, url);
};

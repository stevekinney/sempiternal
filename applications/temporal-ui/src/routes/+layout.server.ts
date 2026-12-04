import type { LayoutServerLoad } from './$types';
import { listProfiles } from '#lib/server/profiles.js';
import { ensureSession } from '#lib/server/session.js';

export const load: LayoutServerLoad = async ({ cookies, url }) => ({
  profiles: await listProfiles(),
  authorizationKey: ensureSession(cookies, url),
});

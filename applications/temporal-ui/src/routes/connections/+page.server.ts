import type { PageServerLoad } from './$types';
import { lastNamespaceCookieName } from '#lib/server/last-namespace.js';
import {
  listProfiles,
  profilesFilePath,
  resolveProfile,
} from '#lib/server/profiles.js';
import { describeProfiles, withTildeHome } from './profile-details.js';

// The gateway answers for one connection at a time and cannot list profiles, so this load reads
// them (paths only) and the remembered namespace, which lives in an `httpOnly` cookie.
export const load: PageServerLoad = async ({ cookies }) => ({
  connectionProfiles: await describeProfiles({
    listProfiles: () => listProfiles(),
    resolveProfile: (id) => resolveProfile(id),
    rememberedNamespace: (id) => cookies.get(lastNamespaceCookieName(id)),
  }),
  profilesFile: withTildeHome(profilesFilePath()),
});

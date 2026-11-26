import type { PageServerLoad } from './$types';
import { loadUnbuilt } from '#lib/unbuilt.js';

// Not built yet: the run frame is real and this tab says so until its page exists.
export const load: PageServerLoad = ({ url }) => loadUnbuilt(url.pathname);

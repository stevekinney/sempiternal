import type { PageServerLoad } from './$types';
import { loadUnbuilt } from '#lib/unbuilt.js';

export const load: PageServerLoad = ({ url }) => loadUnbuilt(url.pathname);

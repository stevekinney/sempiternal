import { error } from '@sveltejs/kit';
import type { PageServerLoad } from './$types';

// A host page for the Playwright harness: it mounts the shared PlanReview before any page that uses
// it is built. It is served only when the test servers set TEMPORAL_UI_HARNESS=1.
export const load: PageServerLoad = () => {
  if (process.env.TEMPORAL_UI_HARNESS !== '1') error(404, 'Not found');
  return {};
};

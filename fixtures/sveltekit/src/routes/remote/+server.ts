import { error, json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { liveFixtureRuns } from '#lib/fixture.server.js';

export const GET: RequestHandler = ({ url }) => {
  const diagnostics = liveFixtureRuns.get(
    url.searchParams.get('fixture') ?? '',
  );
  if (!diagnostics) error(404, 'Live query fixture not found');
  return json(diagnostics, { headers: { 'cache-control': 'no-store' } });
};

import type { RequestHandler } from './$types';
import { healthResponse, registryHealthCheck } from '#lib/server/health.js';
import { listProfiles } from '#lib/server/profiles.js';
import { getConnectionRegistry } from '#lib/server/registry.js';

// Ready once Temporal answers `server.health` on the first configured connection.
export const GET: RequestHandler = () =>
  healthResponse(
    registryHealthCheck(
      getConnectionRegistry(),
      async () => (await listProfiles())[0]?.id,
    ),
  );

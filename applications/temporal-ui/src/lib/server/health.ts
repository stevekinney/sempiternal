// `/healthz`: 200 once Temporal answers `server.health` as serving on the app's first connection,
// 503 until then. A launcher or a supervisor polls it to know the app can do its work, not only
// that it is listening. The check is injectable so a test can hold it in either state.

import { randomUUID } from 'node:crypto';
import { namespaceOperations } from 'sempiternal-web';
import type { ConnectionRegistry } from './connections.js';
import { localTrustPrincipal } from './authorization.js';

export type HealthCheck = () => Promise<boolean>;

export async function healthResponse(check: HealthCheck): Promise<Response> {
  let serving = false;
  try {
    serving = await check();
  } catch {
    serving = false;
  }
  return new Response(serving ? 'OK\n' : 'Temporal is not answering yet.\n', {
    status: serving ? 200 : 503,
    headers: { 'content-type': 'text/plain', 'cache-control': 'no-store' },
  });
}

const health = namespaceOperations.health;

/** Asks one connection's executor for `server.health`; true only for `serving`. */
export function registryHealthCheck(
  registry: ConnectionRegistry,
  connectionId: () => Promise<string | undefined>,
): HealthCheck {
  return async () => {
    const id = await connectionId();
    if (id === undefined) return false;
    const connection = await registry.get(id);
    if (connection === undefined) return false;
    const scope = { connectionId: id, authorizationKey: randomUUID() };
    const result = await connection.executor.execute(
      health.descriptor.id,
      {},
      scope,
      {
        principal: localTrustPrincipal,
        scope,
        authorize: ({ operation }) =>
          operation.id === health.descriptor.id ? 'allowed' : 'forbidden',
      },
    );
    return (
      result.ok &&
      health.output.safeParse(result.data).data?.status === 'serving'
    );
  };
}

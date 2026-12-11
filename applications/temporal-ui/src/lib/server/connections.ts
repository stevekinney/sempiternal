// A registry of long-lived gateway connections, one per `connectionId`, built lazily from profiles.
// A connection stays open between requests; `closeAll` closes every one exactly once on shutdown.

import type { OperatorConnectionConfiguration } from 'sempiternal-web/server';
import type { OperationExecutor } from 'sempiternal-web/server';

/** What the gateway needs from one open connection. */
export type GatewayConnection = {
  id: string;
  settings: Pick<
    OperatorConnectionConfiguration,
    'cluster' | 'namespace' | 'address'
  >;
  /** Runs operations with this connection's credentials. */
  executor: OperationExecutor;
  close(): Promise<void>;
};

/** Builds one connection, or returns `undefined` when the id names no profile. */
export type ConnectionFactory = (
  id: string,
) => Promise<GatewayConnection | undefined>;

export type ConnectionRegistry = {
  /** The open connection for an id, creating it on first use; `undefined` for an unknown id. */
  get(id: string): Promise<GatewayConnection | undefined>;
  closeAll(): Promise<void>;
};

export function createConnectionRegistry(
  factory: ConnectionFactory,
): ConnectionRegistry {
  const connections = new Map<string, Promise<GatewayConnection | undefined>>();
  let closed = false;
  return {
    get(id) {
      if (closed) return Promise.resolve(undefined);
      let pending = connections.get(id);
      if (pending === undefined) {
        pending = factory(id);
        connections.set(id, pending);
        // A failed or unknown connection is not remembered, so a fixed profile works on the next request.
        pending.then(
          (connection) => {
            if (connection === undefined) connections.delete(id);
          },
          () => connections.delete(id),
        );
      }
      return pending;
    },
    async closeAll() {
      if (closed) return;
      closed = true;
      const opened = await Promise.all(
        [...connections.values()].map((pending) =>
          pending.catch(() => undefined),
        ),
      );
      connections.clear();
      await Promise.allSettled(
        opened.flatMap((connection) =>
          connection === undefined ? [] : [connection.close()],
        ),
      );
    },
  };
}

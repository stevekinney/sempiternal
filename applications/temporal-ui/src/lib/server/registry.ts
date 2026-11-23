// The process-wide connection registry, created on first use so building the application never
// opens a connection. `closeAll` runs on adapter-node's shutdown event (see hooks.server.ts).

import {
  createConnectionRegistry,
  type ConnectionRegistry,
} from './connections.js';
import { createOperatorFactory } from './operator-factory.js';

let registry: ConnectionRegistry | undefined;

export function getConnectionRegistry(): ConnectionRegistry {
  registry ??= createConnectionRegistry(createOperatorFactory());
  return registry;
}

/** Closes every open connection, once. Safe to call when none was ever opened. */
export async function closeConnectionRegistry(): Promise<void> {
  const current = registry;
  registry = undefined;
  await current?.closeAll();
}

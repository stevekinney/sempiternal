// Runs the seeded live Temporal server until it is stopped. The setup spawns it detached, because
// a Playwright worker that starts a server may exit before the specs that need it have run, and
// the teardown stops it by process id.
//
// Usage: node tooling/temporal-ui-live-server.ts <database> <featureFlag>... --namespace <name>...

import { mkdirSync, writeFileSync } from 'node:fs';
import {
  statePath,
  stateDirectory,
  liveTemporalPort,
} from './temporal-ui-live-state.ts';
import { toolkitExecutable } from './temporal-server.ts';

const { startTemporalServer } =
  (await import('../packages/sempiternal-web/dist/testing-server.js')) as {
    startTemporalServer: (
      namespaces: readonly string[],
      options: {
        port: number;
        database: string;
        flags: readonly string[];
        serverExecutable: string;
      },
    ) => Promise<{
      address: string;
      namespaces: readonly string[];
      close(): Promise<void>;
    }>;
  };

const [database, flagsJson, ...namespaces] = process.argv.slice(2);
if (
  database === undefined ||
  flagsJson === undefined ||
  namespaces.length === 0
) {
  console.error(
    'Usage: temporal-ui-live-server.ts <database> <flags-json> <namespace>...',
  );
  process.exit(2);
}

const server = await startTemporalServer(namespaces, {
  port: liveTemporalPort(),
  database,
  flags: JSON.parse(flagsJson) as string[],
  serverExecutable: await toolkitExecutable(),
});
mkdirSync(stateDirectory, { recursive: true });
writeFileSync(
  `${statePath}.ready`,
  JSON.stringify({
    pid: process.pid,
    address: server.address,
    namespaces: server.namespaces,
  }),
);
console.log(`Temporal is serving ${server.address}`);

const stop = async () => {
  await server.close().catch(() => undefined);
  process.exit(0);
};
process.on('SIGTERM', stop);
process.on('SIGINT', stop);
setInterval(() => undefined, 60_000);

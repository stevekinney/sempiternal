import { Client, Connection } from '@temporalio/client';
import type { ConnectionOptions } from '@temporalio/client';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

export type TemporalServerOptions = {
  /** Port for Temporal gRPC; zero selects an available loopback port. */
  port?: number;
  database?: string;
  persistenceConfig?: string;
  flags?: readonly string[];
  /** Explicit path to the embedded temporal-server executable. */
  serverExecutable?: string;
  cluster?: { name: string; initialFailoverVersion: number };
  jwksFile?: string;
  archiveDirectory?: string;
  dynamicConfigFile?: string;
  uiPort?: number;
  uiOIDCConfig?: string;
  seedConnection?: Omit<ConnectionOptions, 'address'>;
  seed?: (context: TemporalServerSeedContext) => void | Promise<void>;
};

export type TemporalServerSeedContext = {
  address: string;
  namespaces: readonly string[];
  client: Client;
};

export type TemporalServer = {
  readonly address: string;
  readonly namespaces: readonly string[];
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
};

const readySchema = z.object({
  address: z.string().regex(/^127\.0\.0\.1:[1-9][0-9]*$/),
  namespaces: z.array(z.string()),
});

function executablePath(options: TemporalServerOptions): string {
  return (
    options.serverExecutable ??
    process.env.TEMPORAL_NATIVE_EXECUTABLE ??
    'temporal-server'
  );
}

/** Start a disposable loopback Temporal server for Node-based tests. */
export async function startTemporalServer(
  namespaces: readonly string[],
  options: TemporalServerOptions = {},
): Promise<TemporalServer> {
  if (namespaces.length === 0)
    throw new Error('At least one namespace is required.');
  const requestedNamespaces = [...new Set(namespaces)];
  if (requestedNamespaces.length !== namespaces.length)
    throw new Error('Temporal server namespaces must be unique.');

  const child = spawn(
    process.execPath,
    [
      fileURLToPath(new URL('./operator-cli.js', import.meta.url)),
      'server',
      'start',
      '--native-executable',
      executablePath(options),
      '--shutdown-on-stdin-close',
      '--port',
      String(options.port ?? 0),
      ...requestedNamespaces.flatMap((name) => ['--namespace', name]),
      ...(options.database ? ['--database', options.database] : []),
      ...(options.persistenceConfig
        ? ['--persistence-config', options.persistenceConfig]
        : []),
      ...(options.cluster
        ? [
            '--cluster-name',
            options.cluster.name,
            '--initial-failover-version',
            String(options.cluster.initialFailoverVersion),
            '--global-namespaces',
          ]
        : []),
      ...(options.jwksFile ? ['--jwks-file', options.jwksFile] : []),
      ...(options.uiPort === undefined
        ? []
        : ['--ui-port', String(options.uiPort)]),
      ...(options.uiOIDCConfig
        ? ['--ui-oidc-config', options.uiOIDCConfig]
        : []),
      ...(options.archiveDirectory
        ? ['--archive-directory', options.archiveDirectory]
        : []),
      ...(options.dynamicConfigFile
        ? ['--dynamic-config-file', options.dynamicConfigFile]
        : []),
      ...(options.flags ?? []).flatMap((value) => [
        '--dynamic-config-value',
        value,
      ]),
    ],
    { stdio: ['pipe', 'pipe', 'pipe'] },
  );
  child.stdin.on('error', () => undefined);
  const output = createInterface({ input: child.stdout });
  let diagnostics = '';
  child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
    diagnostics = (diagnostics + chunk).slice(-8192);
  });
  const closed = new Promise<{
    code: number | null;
    signal: NodeJS.Signals | null;
    error?: Error;
  }>((resolve) => {
    let error: Error | undefined;
    child.once('error', (failure) => {
      error = failure;
    });
    child.once('close', (code, signal) => resolve({ code, signal, error }));
  });
  let closePromise: Promise<void> | undefined;
  const close = () => {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      child.stdin.end();
      const { code, signal, error } = await closed;
      if (code !== 0)
        throw new Error(
          `Temporal server exited (${code ?? signal}): ${diagnostics}`,
          { cause: error },
        );
    })();
    return closePromise;
  };

  let phase = 'readiness';
  try {
    const readinessController = new AbortController();
    const readinessTimeout = globalThis.setTimeout(
      () => readinessController.abort(),
      20_000,
    );
    const readiness = await Promise.race([
      once(output, 'line', { signal: readinessController.signal }),
      closed.then(({ error }) => {
        throw new Error('Temporal server exited before readiness', {
          cause: error,
        });
      }),
    ]).finally(() => {
      globalThis.clearTimeout(readinessTimeout);
      readinessController.abort();
    });
    const ready = readySchema.parse(JSON.parse(readiness[0]));
    if (
      ready.namespaces.length !== requestedNamespaces.length ||
      ready.namespaces.some(
        (name, index) => name !== requestedNamespaces[index],
      )
    )
      throw new Error('Temporal server reported unexpected namespaces.');

    if (options.seed) {
      phase = 'seed';
      const connection = Connection.lazy({
        ...options.seedConnection,
        address: ready.address,
      });
      try {
        await connection.ensureConnected();
        const client = new Client({
          connection,
          namespace: requestedNamespaces[0],
        });
        await options.seed({
          address: ready.address,
          namespaces: requestedNamespaces,
          client,
        });
      } finally {
        await connection.close();
      }
    }
    if (child.exitCode !== null || child.signalCode !== null)
      throw new Error('Temporal server exited during startup.');
    return {
      address: ready.address,
      namespaces: requestedNamespaces,
      close,
      [Symbol.asyncDispose]: close,
    };
  } catch (error) {
    child.stdin.destroy();
    await closed;
    throw new Error(`Temporal server ${phase} failed: ${diagnostics}`, {
      cause: error,
    });
  } finally {
    output.close();
  }
}

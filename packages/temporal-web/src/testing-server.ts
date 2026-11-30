import { Client } from '@temporalio/client';
import type { ConnectionOptions } from '@temporalio/client';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createRequire } from 'node:module';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import {
  loadServerConfiguration,
  prepareTemporalServer,
} from './server-configuration.js';
import { lazyTemporalConnection } from './server/connection.js';
import type { TemporalServerConfiguration } from './server-configuration.js';

export {
  prepareTemporalServer,
  resolveServerConfiguration,
} from './server-configuration.js';
export type { TemporalServerConfiguration } from './server-configuration.js';

export type TemporalServerOptions = {
  /** Explicit shared server configuration or the path to its YAML file. */
  configuration?: TemporalServerConfiguration | string | URL;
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
  readonly uiUrl?: string;
  readonly codecUrl?: string;
  readonly namespaces: readonly string[];
  close(): Promise<void>;
  [Symbol.asyncDispose](): Promise<void>;
};

const readySchema = z.object({
  address: z.string().regex(/^127\.0\.0\.1:[1-9][0-9]*$/),
  namespaces: z.array(z.string()),
  uiUrl: z.string().optional(),
});

export type NativeTemporalServerConfiguration = {
  port: number;
  uiPort: number;
  namespaces: readonly string[];
  clusterName: string;
  initialFailoverVersion: number;
  globalNamespaces?: boolean;
  database?: string;
  persistenceConfigFile?: string;
  jwksFile?: string;
  archiveDirectory?: string;
  dynamicConfigFile?: string;
  dynamicConfigValues: readonly string[];
  uiOIDCConfig?: string;
  uiCodecEndpoint?: string;
};

function nativeExecutable(explicitPath?: string) {
  const override = explicitPath ?? process.env.TEMPORAL_NATIVE_EXECUTABLE;
  if (override !== undefined) return override;
  const { platform, arch } = process;
  if (
    (platform === 'darwin' || platform === 'linux') &&
    (arch === 'arm64' || arch === 'x64')
  ) {
    try {
      return createRequire(import.meta.url).resolve(
        `temporal-server-${platform}-${arch}/bin/temporal-server`,
      );
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== 'MODULE_NOT_FOUND'
      )
        throw error;
    }
  }
  return 'temporal-server';
}

/** Launch the native process using JSON on stdin. Close stdin for graceful shutdown. */
export function spawnNativeTemporalServer(
  configuration: NativeTemporalServerConfiguration,
  executable?: string,
) {
  const port = z.number().int().min(0).max(65535);
  port.parse(configuration.port);
  port.parse(configuration.uiPort);
  const nonempty = z
    .string()
    .min(1)
    .refine((value) => value.trim() === value);
  z.array(nonempty).parse(configuration.namespaces);
  nonempty.parse(configuration.clusterName);
  z.number().int().min(1).max(9).parse(configuration.initialFailoverVersion);
  z.array(z.string().regex(/^[^\s=]+=[\s\S]*\S[\s\S]*$/)).parse(
    configuration.dynamicConfigValues,
  );
  if (configuration.database && configuration.persistenceConfigFile)
    throw new Error('Use either --database or --persistence-config.');
  if (
    configuration.dynamicConfigFile &&
    configuration.dynamicConfigValues.length
  )
    throw new Error(
      'Use either --dynamic-config-file or --dynamic-config-value.',
    );
  if (configuration.uiOIDCConfig && !configuration.uiPort)
    throw new Error('--ui-oidc-config requires --ui-port.');

  return spawnNativeProcess(configuration, executable);
}

/** Start only the bundled Web UI process, pointing it at an existing Temporal frontend. */
export function spawnNativeTemporalUi(
  configuration: {
    address: string;
    port: number;
    oidcConfig?: string;
    codecEndpoint?: string;
    tls?: {
      caFile?: string;
      certFile?: string;
      keyFile?: string;
      serverName: string;
      enableHostVerification: true;
    };
  },
  executable?: string,
) {
  return spawnNativeProcess({ standaloneUI: configuration }, executable);
}

function spawnNativeProcess(configuration: object, executable?: string) {
  const child = spawn(nativeExecutable(executable), [], {
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  child.stdin.write(JSON.stringify(configuration) + '\n');
  return child;
}

/** Start a disposable loopback Temporal server with explicit namespaces. */
export function startTemporalServer(
  namespaces: readonly string[],
  options?: TemporalServerOptions,
): Promise<TemporalServer>;
/** Start a disposable server using the configured namespaces or the default namespace. */
export function startTemporalServer(
  options: TemporalServerOptions,
): Promise<TemporalServer>;
export async function startTemporalServer(
  namespacesOrOptions: readonly string[] | TemporalServerOptions,
  explicitOptions: TemporalServerOptions = {},
): Promise<TemporalServer> {
  const options = isNamespaceList(namespacesOrOptions)
    ? explicitOptions
    : namespacesOrOptions;
  const settings = await loadServerConfiguration(options.configuration);
  const namespaces = isNamespaceList(namespacesOrOptions)
    ? namespacesOrOptions
    : (settings.namespaces ?? ['default']);
  if (namespaces.length === 0)
    throw new Error('At least one namespace is required.');
  const requestedNamespaces = [...new Set(namespaces)];
  if (requestedNamespaces.length !== namespaces.length)
    throw new Error('Temporal server namespaces must be unique.');

  const prepared = await prepareTemporalServer(
    {
      ...settings,
      namespaces: requestedNamespaces,
      port: options.port ?? settings.port,
      uiPort: options.uiPort ?? settings.uiPort,
      clusterName: options.cluster?.name ?? settings.clusterName,
      initialFailoverVersion:
        options.cluster?.initialFailoverVersion ??
        settings.initialFailoverVersion,
      globalNamespaces:
        options.cluster !== undefined || settings.globalNamespaces,
      database:
        options.database ??
        (options.persistenceConfig === undefined
          ? settings.database
          : undefined),
      persistenceConfig:
        options.persistenceConfig ??
        (options.database === undefined
          ? settings.persistenceConfig
          : undefined),
      jwksFile: options.jwksFile ?? settings.jwksFile,
      archiveDirectory: options.archiveDirectory ?? settings.archiveDirectory,
      dynamicConfigFile:
        options.dynamicConfigFile ?? settings.dynamicConfigFile,
      dynamicConfigValues: options.flags ?? settings.dynamicConfigValues,
      uiOidcConfig: options.uiOIDCConfig ?? settings.uiOidcConfig,
    },
    { port: 0, namespaces: requestedNamespaces },
  );
  try {
    return await startPreparedTemporalServer(
      prepared,
      options,
      requestedNamespaces,
    );
  } catch (error) {
    await prepared.close();
    throw error;
  }
}

function isNamespaceList(
  value: readonly string[] | TemporalServerOptions,
): value is readonly string[] {
  return Array.isArray(value);
}

async function startPreparedTemporalServer(
  prepared: Awaited<ReturnType<typeof prepareTemporalServer>>,
  options: TemporalServerOptions,
  requestedNamespaces: readonly string[],
): Promise<TemporalServer> {
  const child = spawnNativeTemporalServer(
    prepared.configuration,
    options.serverExecutable,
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
    })().finally(prepared.close);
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
      const connection = lazyTemporalConnection({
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
      uiUrl: ready.uiUrl,
      codecUrl: prepared.codecUrl,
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

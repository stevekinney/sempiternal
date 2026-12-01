import { Client, Connection } from '@temporalio/client';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { createTemporalOperator, readLocalFile } from 'temporal-web/server';
import { serverFlags } from './operator-flags.js';
import { launchUi, type LaunchedUi } from './ui-launcher.js';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import {
  prepareTemporalServer,
  resolveServerConfiguration,
  spawnNativeTemporalServer,
} from 'temporal-web/testing/server';

const usage = `Usage: sempiternal server start [options]
  --port PORT                       Loopback gRPC port (default 7233, 0 picks a port)
  --mcp-port PORT                   Enable the authenticated loopback MCP HTTP listener (0 picks a port)
  --mcp-token-file PATH              Required bearer token file for --mcp-port
  --mcp-temporal-token-file PATH     Separate Temporal JWT file for an authenticated frontend
  --namespace NAME                  Provision a namespace (repeatable, default default)
  --database PATH                   SQLite file (defaults to a temporary database)
  --persistence-config PATH         Temporal persistence YAML for existing external databases
  --ui                              Serve the Temporal UI on its default port (gRPC port + 1000)
  --ui-port PORT                    Serve the Temporal UI on loopback (0 disables)
  --ui-oidc-config PATH              Temporal UI OIDC provider settings YAML
  --ui-codec-endpoint URL            Point the Temporal UI at a trusted external Codec Server
  --codec-key-file PATH             Start an accompanying Codec Server with a 32-byte AES key
  --codec-module PATH               Start an accompanying Codec Server from a trusted module
  --codec-port PORT                 Accompanying Codec Server port (default 0)
  --jwks-file PATH                   Enable JWT authentication using this public JWKS file
  --archive-directory PATH          Enable file-based History and Visibility archival
  --cluster-name NAME                Replication cluster name (default active)
  --initial-failover-version NUMBER  Cluster failover version (default 1)
  --global-namespaces                Enable global namespaces
  --dynamic-config-file PATH         Temporal dynamic configuration YAML
  --dynamic-config-value KEY=VALUE   Inline YAML dynamic configuration (repeatable)
  --shutdown-on-stdin-close          Stop when the parent closes stdin
  --native-executable PATH           Path to the embedded temporal-server executable`;

const mcpPortSchema = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(0).max(65535));
const readySchema = z
  .object({
    address: z.string().regex(/^127\.0\.0\.1:[1-9][0-9]*$/),
    namespaces: z.array(z.string()).min(1),
  })
  .loose();

async function prepareEmbeddedMcp(
  port: number,
  tokenFile: string,
  temporalTokenFile?: string,
) {
  const token = (await readLocalFile(tokenFile, 8192)).trim();
  if (token.length < 32 || !/^[-a-zA-Z0-9_.~+/]+=*$/.test(token))
    throw new Error(
      'The MCP token file must contain a bearer token of at least 32 characters.',
    );
  const digest = (value: string) => createHash('sha256').update(value).digest();
  const expected = digest(token);
  const temporalToken =
    temporalTokenFile === undefined
      ? undefined
      : (await readLocalFile(temporalTokenFile, 8192)).trim();
  if (
    temporalToken !== undefined &&
    (!temporalToken || temporalToken === token)
  )
    throw new Error(
      'The Temporal JWT must be a nonempty credential separate from the MCP bearer token.',
    );
  const { startMcpHttpServer } = await import('temporal-mcp');
  return async ({ address, namespaces }: z.output<typeof readySchema>) => {
    const namespace = namespaces[0]!;
    const connection = Connection.lazy({
      address,
      apiKey: temporalToken,
      tls: false,
    });
    const scope = {
      connectionId: 'embedded-temporal',
      authorizationKey: randomUUID(),
    };
    try {
      const client = new Client({ connection, namespace });
      const mcp = await startMcpHttpServer({
        port,
        operator: createTemporalOperator(client, { identity: 'embedded-mcp' }),
        namespace,
        authenticate(request) {
          const bearer = /^Bearer ([-a-zA-Z0-9_.~+/]+=*)$/i.exec(
            request.headers.get('authorization') ?? '',
          )?.[1];
          if (!bearer || !timingSafeEqual(expected, digest(bearer))) return;
          return {
            principal: 'embedded-mcp',
            scope,
            authorize: ({ resource }) =>
              resource.kind === 'connection' ||
              ('namespace' in resource &&
                namespaces.includes(resource.namespace))
                ? 'allowed'
                : 'forbidden',
          };
        },
      });
      return {
        url: mcp.url,
        async close() {
          try {
            await mcp.close();
          } finally {
            await connection.close();
          }
        },
      };
    } catch (error) {
      await connection.close();
      throw error;
    }
  };
}

/**
 * The configuration the native child receives. The Temporal UI runs as its own Node process (see
 * `ui-launcher.ts`), so the native binary is told to serve no UI of its own; the UI port, OIDC file
 * and codec endpoint go to the launcher instead.
 */
export function nativeConfiguration<
  Configuration extends {
    uiPort: number;
    uiOIDCConfig?: string;
    uiCodecEndpoint?: string;
  },
>(configuration: Configuration): Configuration {
  const {
    uiOIDCConfig: _oidc,
    uiCodecEndpoint: _codec,
    ...rest
  } = configuration;
  return { ...rest, uiPort: 0 } as Configuration;
}

export async function runOperatorHost(
  arguments_: readonly string[],
  defaults?: { database: string; namespaces: readonly string[] },
) {
  if (
    arguments_.length === 0 ||
    arguments_.includes('--help') ||
    arguments_.includes('-h')
  ) {
    process.stdout.write(usage + '\n');
    return 0;
  }
  if (arguments_[0] !== 'start') throw new Error(usage);
  const { values } = parseArgs({
    args: arguments_.slice(1),
    options: serverFlags,
  });
  const {
    namespace,
    'dynamic-config-value': dynamicConfigValues,
    ...flags
  } = values;
  if (flags.database !== undefined && flags['persistence-config'] !== undefined)
    throw new Error('Use either --database or --persistence-config.');
  const mcpPort = mcpPortSchema.optional().parse(values['mcp-port']);
  const mcpTokenFile = values['mcp-token-file'];
  if ((mcpPort === undefined) !== (mcpTokenFile === undefined))
    throw new Error(
      '--mcp-port and --mcp-token-file must be supplied together.',
    );
  const settings = await resolveServerConfiguration({
    ...flags,
    namespaces: namespace,
    dynamicConfigValues,
  });
  const mcpTemporalTokenFile = values['mcp-temporal-token-file'];
  if (
    mcpTemporalTokenFile !== undefined &&
    (mcpPort === undefined || !settings.jwksFile)
  )
    throw new Error(
      '--mcp-temporal-token-file requires MCP and a JWT-enabled Temporal frontend.',
    );
  if (
    mcpPort !== undefined &&
    settings.jwksFile &&
    mcpTemporalTokenFile === undefined
  )
    throw new Error(
      'JWT-enabled Temporal requires a separate --mcp-temporal-token-file.',
    );
  let prepared: Awaited<ReturnType<typeof prepareTemporalServer>> | undefined;
  let remoteMcp: { url: string; close(): Promise<void> } | undefined;
  let ui: LaunchedUi | undefined;
  let uiFailed = false;
  let stopped = false;
  let stopNative: (() => void) | undefined;
  const stop = () => {
    stopped = true;
    stopNative?.();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  if (values['shutdown-on-stdin-close']) {
    process.stdin.once('end', stop);
    process.stdin.resume();
  }
  try {
    prepared = await prepareTemporalServer(
      {
        ...settings,
        database:
          flags['persistence-config'] === undefined
            ? settings.database
            : undefined,
        persistenceConfig:
          flags.database === undefined ? settings.persistenceConfig : undefined,
        namespaces: settings.namespaces && [...new Set(settings.namespaces)],
      },
      {
        port: 7233,
        namespaces: defaults?.namespaces ?? ['default'],
        database: defaults?.database,
      },
    );
    const launchMcp =
      mcpPort !== undefined && mcpTokenFile !== undefined
        ? await prepareEmbeddedMcp(mcpPort, mcpTokenFile, mcpTemporalTokenFile)
        : undefined;
    if (stopped) return 0;
    const { configuration } = prepared;
    const child = spawnNativeTemporalServer(
      nativeConfiguration(configuration),
      values['native-executable'],
    );
    stopNative = () => child.stdin.end();
    child.stdin.on('error', stop);
    child.stderr.pipe(process.stderr, { end: false });
    const exited = new Promise<number>((resolve, reject) => {
      child.once('error', (error) => {
        if ('code' in error && error.code === 'ENOENT') {
          reject(
            new Error(
              'Temporal Server executable is missing. Install with optional dependencies enabled or set TEMPORAL_NATIVE_EXECUTABLE to a built server.',
              { cause: error },
            ),
          );
          return;
        }
        reject(error);
      });
      child.once('close', (code) => resolve(code ?? 1));
    });
    const { codecUrl } = prepared;
    const uiPort = configuration.uiPort;
    if (!codecUrl && !launchMcp && !uiPort) {
      child.stdout.pipe(process.stdout, { end: false });
      return await exited;
    }

    const lines = createInterface({ input: child.stdout });
    let reportError: unknown;
    let report: Promise<void> | undefined;
    lines.once('line', (line) => {
      report = (async () => {
        const ready = readySchema.parse(JSON.parse(line));
        remoteMcp = await launchMcp?.(ready);
        if (uiPort && !stopped)
          ui = await launchUi({
            port: uiPort,
            connection: {
              address: ready.address,
              namespace: ready.namespaces[0],
              codecEndpoint: configuration.uiCodecEndpoint,
            },
            oidcConfig: configuration.uiOIDCConfig,
            log: (text) => process.stderr.write(text),
          });
        // The UI ending on its own stops the server too, rather than leaving a ready line that
        // names a UI nothing serves.
        void ui?.exited.then((code) => {
          if (stopped) return;
          uiFailed = true;
          process.stderr.write(
            `The Temporal UI exited with code ${code}; stopping the server.\n`,
          );
          stop();
        });
        if (!stopped)
          process.stdout.write(
            JSON.stringify({
              ...ready,
              uiUrl: ui?.url,
              codecUrl,
              mcpUrl: remoteMcp?.url,
            }) + '\n',
          );
      })().catch((error: unknown) => {
        reportError = error;
        stop();
      });
    });
    try {
      const code = await exited;
      await report;
      if (reportError) throw reportError;
      return uiFailed ? 1 : code;
    } finally {
      lines.close();
    }
  } finally {
    process.off('SIGINT', stop);
    process.off('SIGTERM', stop);
    if (values['shutdown-on-stdin-close']) {
      process.stdin.off('end', stop);
      process.stdin.pause();
    }
    try {
      await ui?.close();
      await remoteMcp?.close();
    } finally {
      await prepared?.close();
    }
  }
}

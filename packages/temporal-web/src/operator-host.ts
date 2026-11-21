import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { startConfiguredCodecServer } from './operator-codec.js';

const usage = `Usage: temporal server start [options]
  --port PORT                       Loopback gRPC port (default 7233, 0 picks a port)
  --namespace NAME                  Provision a namespace (repeatable, default default)
  --database PATH                   SQLite file (defaults to a temporary database)
  --persistence-config PATH         Temporal persistence YAML for existing external databases
  --ui-port PORT                    Serve the bundled Web UI on loopback (0 disables)
  --ui-oidc-config PATH              Web UI OIDC provider settings YAML
  --ui-codec-endpoint URL            Point the Web UI at a trusted external Codec Server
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

const port = z
  .string()
  .regex(/^\d+$/)
  .transform(Number)
  .pipe(z.number().int().min(0).max(65535));
const nonempty = z
  .string()
  .min(1)
  .refine((value) => value.trim() === value);
const dynamicValue = z.string().regex(/^[^\s=]+=[\s\S]*\S[\s\S]*$/);
const codecEndpoint = z.url().refine((raw) => {
  const url = new URL(raw);
  return (
    !url.username &&
    !url.password &&
    !url.search &&
    !url.hash &&
    (url.protocol === 'https:' ||
      (url.protocol === 'http:' &&
        ((isIP(url.hostname) === 4 && url.hostname.startsWith('127.')) ||
          url.hostname === '[::1]')))
  );
});

function serverExecutable(explicitPath?: string) {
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

export async function runOperatorHost(arguments_: readonly string[]) {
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
    options: {
      'native-executable': { type: 'string' },
      'codec-key-file': { type: 'string' },
      'codec-module': { type: 'string' },
      'codec-port': { type: 'string' },
      'ui-port': { type: 'string' },
      'ui-codec-endpoint': { type: 'string' },
      'ui-oidc-config': { type: 'string' },
      'shutdown-on-stdin-close': { type: 'boolean' },
      port: { type: 'string' },
      namespace: { type: 'string', multiple: true },
      database: { type: 'string' },
      'persistence-config': { type: 'string' },
      'jwks-file': { type: 'string' },
      'archive-directory': { type: 'string' },
      'cluster-name': { type: 'string' },
      'initial-failover-version': { type: 'string' },
      'global-namespaces': { type: 'boolean' },
      'dynamic-config-file': { type: 'string' },
      'dynamic-config-value': { type: 'string', multiple: true },
    },
  });
  const configuration = {
    port: port.parse(values.port ?? '7233'),
    uiPort: port.parse(values['ui-port'] ?? '0'),
    namespaces: [
      ...new Set(z.array(nonempty).parse(values.namespace ?? ['default'])),
    ],
    database: values.database,
    persistenceConfigFile: values['persistence-config'],
    jwksFile: values['jwks-file'],
    archiveDirectory: values['archive-directory'],
    clusterName: nonempty.parse(values['cluster-name'] ?? 'active'),
    initialFailoverVersion: z
      .string()
      .regex(/^[1-9]$/)
      .transform(Number)
      .parse(values['initial-failover-version'] ?? '1'),
    globalNamespaces: values['global-namespaces'],
    dynamicConfigFile: values['dynamic-config-file'],
    dynamicConfigValues: z
      .array(dynamicValue)
      .parse(values['dynamic-config-value'] ?? []),
    uiOIDCConfig: values['ui-oidc-config'],
    uiCodecEndpoint: values['ui-codec-endpoint'],
  };
  const keyFile = values['codec-key-file'];
  const modulePath = values['codec-module'];
  const codecPort = port.parse(values['codec-port'] ?? '0');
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
  if (
    configuration.uiCodecEndpoint &&
    (!configuration.uiPort ||
      !codecEndpoint.safeParse(configuration.uiCodecEndpoint).success)
  )
    throw new Error(
      '--ui-codec-endpoint requires --ui-port and a trusted HTTPS or literal loopback endpoint.',
    );
  if (configuration.uiCodecEndpoint && (keyFile || modulePath))
    throw new Error('Choose an external or accompanying Codec Server.');
  if (values['codec-port'] !== undefined && !keyFile && !modulePath)
    throw new Error(
      '--codec-port requires --codec-key-file or --codec-module.',
    );

  const executable = serverExecutable(values['native-executable']);
  let codec: Awaited<ReturnType<typeof startConfiguredCodecServer>> | undefined;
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
    if (keyFile || modulePath) {
      codec = await startConfiguredCodecServer({
        keyFile,
        modulePath,
        port: codecPort,
        allowedOrigins: configuration.uiPort
          ? [`http://127.0.0.1:${configuration.uiPort}`]
          : [],
      });
      if (configuration.uiPort) configuration.uiCodecEndpoint = codec.address;
    }
    if (stopped) return 0;
    const child = spawn(executable, [], {
      stdio: ['pipe', codec ? 'pipe' : 'inherit', 'inherit'],
    });
    stopNative = () => child.stdin?.end();
    child.stdin?.on('error', stop);
    const exited = new Promise<number>((resolve, reject) => {
      child.once('error', (error) => {
        if ('code' in error && error.code === 'ENOENT') {
          reject(
            new Error(
              'Temporal Server executable is missing. Install temporal-web with optional dependencies or set TEMPORAL_NATIVE_EXECUTABLE to a built server.',
              { cause: error },
            ),
          );
          return;
        }
        reject(error);
      });
      child.once('close', (code) => resolve(code ?? 1));
    });
    child.stdin?.write(JSON.stringify(configuration) + '\n');
    const codecUrl = codec?.address;
    if (!codecUrl || !child.stdout) return await exited;

    const lines = createInterface({ input: child.stdout });
    let reportError: unknown;
    lines.once('line', (line) => {
      try {
        process.stdout.write(
          JSON.stringify({ ...JSON.parse(line), codecUrl }) + '\n',
        );
      } catch (error) {
        reportError = error;
        stop();
      }
    });
    try {
      const code = await exited;
      if (reportError) throw reportError;
      return code;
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
    await codec?.close();
  }
}

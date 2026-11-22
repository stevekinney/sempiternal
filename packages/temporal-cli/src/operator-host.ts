import { serverFlags } from './operator-flags.js';
import { resolveServerConfiguration } from './server-configuration.js';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isIP } from 'node:net';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { startConfiguredCodecServer } from 'temporal-web/server';
import { spawnNativeTemporalServer } from 'temporal-web/testing/server';

const usage = `Usage: temporal server start [options]
  --port PORT                       Loopback gRPC port (default 7233, 0 picks a port)
  --namespace NAME                  Provision a namespace (repeatable, default default)
  --database PATH                   SQLite file (defaults to a temporary database)
  --persistence-config PATH         Temporal persistence YAML for existing external databases
  --ui                              Enable the bundled Web UI with its default port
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
  const settings = await resolveServerConfiguration({
    ...flags,
    namespaces: namespace,
    dynamicConfigValues,
  });
  const database =
    flags['persistence-config'] === undefined ? settings.database : undefined;
  const persistenceConfigFile =
    flags.database === undefined ? settings.persistenceConfig : undefined;
  if (database && persistenceConfigFile)
    throw new Error('Configure either database or persistenceConfig.');
  const inlinePersistence =
    database || persistenceConfigFile ? undefined : settings.persistence;
  const configuration = {
    port: settings.port,
    uiPort:
      settings.uiPort ??
      (settings.ui
        ? settings.port + (settings.port > 64535 ? -1000 : 1000)
        : 0),
    namespaces: [
      ...new Set(settings.namespaces ?? defaults?.namespaces ?? ['default']),
    ],
    database:
      database ??
      (persistenceConfigFile || inlinePersistence !== undefined
        ? undefined
        : defaults?.database),
    persistenceConfigFile,
    jwksFile: settings.jwksFile,
    archiveDirectory: settings.archiveDirectory,
    clusterName: settings.clusterName,
    initialFailoverVersion: settings.initialFailoverVersion,
    globalNamespaces: settings.globalNamespaces,
    dynamicConfigFile: settings.dynamicConfigFile,
    dynamicConfigValues: settings.dynamicConfigValues,
    uiOIDCConfig: settings.uiOidcConfig,
    uiCodecEndpoint: settings.uiCodecEndpoint,
  };
  const keyFile = settings.codecKeyFile;
  const modulePath = settings.codecModule;
  const codecPort = settings.codecPort ?? 0;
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
  if (settings.codecPort !== undefined && !keyFile && !modulePath)
    throw new Error(
      '--codec-port requires --codec-key-file or --codec-module.',
    );

  let temporaryDirectory: string | undefined;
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
    if (inlinePersistence !== undefined) {
      temporaryDirectory = await mkdtemp(
        join(tmpdir(), 'temporal-persistence-'),
      );
      configuration.persistenceConfigFile = join(
        temporaryDirectory,
        'persistence.yaml',
      );
      await writeFile(configuration.persistenceConfigFile, inlinePersistence, {
        mode: 0o600,
      });
    }
    if (stopped) return 0;
    const child = spawnNativeTemporalServer(
      configuration,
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
    const codecUrl = codec?.address;
    if (!codecUrl) {
      child.stdout.pipe(process.stdout, { end: false });
      return await exited;
    }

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
    try {
      await codec?.close();
    } finally {
      if (temporaryDirectory)
        await rm(temporaryDirectory, { recursive: true, force: true });
    }
  }
}

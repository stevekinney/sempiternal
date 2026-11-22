import { serverFlags } from './operator-flags.js';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import {
  prepareTemporalServer,
  resolveServerConfiguration,
  spawnNativeTemporalServer,
} from 'temporal-web/testing/server';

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
  let prepared: Awaited<ReturnType<typeof prepareTemporalServer>> | undefined;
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
    if (stopped) return 0;
    const child = spawnNativeTemporalServer(
      prepared.configuration,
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
    await prepared?.close();
  }
}

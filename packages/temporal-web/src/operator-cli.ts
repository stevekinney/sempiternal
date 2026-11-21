#!/usr/bin/env node
import { authorizationFlags, operatorFlags } from './operator-flags.js';
import { Client, Connection } from '@temporalio/client';
import { Console } from 'node:console';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { runOfflineDiscovery } from './operator-discovery.js';
import { serveOperator } from './operator-mcp.js';
import { describeOperationSchemas, schemaOperation } from './discovery.js';
import { protocolVersion } from './protocol.js';
import { connectionContextSchema } from './references.js';
import { createTemporalOperator } from './server/operator.js';
import type { TemporalOperatorOptions } from './server/operator.js';
import {
  beginOperatorOIDCLogin,
  clearOperatorOIDCSession,
  inspectOperatorOIDCSession,
} from './operator-auth.js';
import {
  configuredOperatorCodec,
  readOperatorToken,
  resolveOperatorConnection,
} from './operator-configuration.js';
import { readOperatorInput } from './operator-input.js';
import { applicationManifestOperation } from './application-manifest.js';
import { historyCompareOperation } from './history-comparison.js';
import { doctorOperation } from './doctor.js';
import { diagnoseTemporalConnection } from './server/doctor.js';
import { createRemotePayloadCodec } from './server/codec-server.js';
import {
  defaultReceiptDirectory,
  runWithStartReceipt,
} from './operator-receipts.js';
import type { OperatorEnvelope } from './operator-receipts.js';
import type { RequestContext } from './server/authorization.js';

const output = (value: unknown) =>
  process.stdout.write(`${JSON.stringify(value)}\n`);
function parseDuration(value: string) {
  const pattern = /(\d+(?:\.\d*)?|\.\d+)(ns|us|µs|μs|ms|s|m|h)/gy;
  const units: Record<string, number> = {
    ns: 1e-6,
    us: 1e-3,
    µs: 1e-3,
    μs: 1e-3,
    ms: 1,
    s: 1000,
    m: 60_000,
    h: 3_600_000,
  };
  const segments = [...value.matchAll(pattern)];
  const milliseconds = Math.ceil(
    segments.reduce(
      (sum, [, amount, unit]) => sum + Number(amount) * units[unit!]!,
      0,
    ),
  );
  if (
    segments.map(([segment]) => segment).join('') !== value ||
    milliseconds < 1 ||
    milliseconds > 2_147_483_647
  )
    throw new Error('Specify a positive --timeout duration such as 15s.');
  return milliseconds;
}

const authUsage = 'Usage: temporal auth <login|status|logout> [options]';

async function runOperatorAuth(args: readonly string[]): Promise<void> {
  const command = args[0];
  if (!command || command === '--help' || command === '-h') {
    process.stdout.write(`${authUsage}\n`);
    return;
  }
  if (!['login', 'status', 'logout'].includes(command))
    throw new Error(authUsage);
  if (args.includes('--help') || args.includes('-h')) {
    process.stdout.write(
      `${authUsage}\n  --profile NAME  --profiles-file PATH  --session-file PATH  --issuer URL  --client-id ID  --address HOST:PORT  --tls  --scopes SCOPES  --callback-port PORT\n`,
    );
    return;
  }
  const { values } = parseArgs({
    args: args.slice(1),
    allowNegative: true,
    options: authorizationFlags,
  });
  const {
    oidcSessionFile: sessionFile,
    address,
    tls,
  } = await resolveOperatorConnection({
    profile: values.profile,
    profilesFile: values['profiles-file'],
    address: values.address,
    tls: values.tls,
    oidcSessionFile: values['session-file'],
  });
  if (!sessionFile)
    throw new Error(
      'Invalid auth options. Pass --session-file and use --help for the available options.',
    );
  const path = resolve(sessionFile);
  if (command === 'status') {
    const summary = await inspectOperatorOIDCSession(path);
    if (!summary)
      throw new Error(
        'could not use the configured OIDC session; run temporal auth login',
      );
    process.stdout.write(JSON.stringify(summary) + '\n');
    return;
  }
  if (command === 'logout') return clearOperatorOIDCSession(path);
  const issuer = values['issuer'];
  const clientId = values['client-id'];
  const scopes = String(values['scopes'] ?? 'openid offline_access')
    .split(/\s+/)
    .filter(Boolean);
  const callbackPort = Number(values['callback-port'] ?? 0);
  if (!issuer || !clientId)
    throw new Error('Login requires an issuer and client ID.');
  const flow = await beginOperatorOIDCLogin({
    sessionFile: path,
    issuer,
    clientId,
    scopes,
    address,
    tls,
    callbackPort,
  });
  process.stdout.write(
    `Open this URL in your browser:\n${flow.authorizationUrl}\n`,
  );
  process.stdout.write(JSON.stringify(await flow.completion) + '\n');
}

async function waitForHostShutdown(watchStdin: boolean) {
  const { promise, resolve } = Promise.withResolvers<void>();
  process.once('SIGINT', resolve);
  process.once('SIGTERM', resolve);
  if (watchStdin) {
    process.stdin.once('end', resolve);
    process.stdin.resume();
  }
  try {
    if (!watchStdin || !process.stdin.readableEnded) await promise;
  } finally {
    process.off('SIGINT', resolve);
    process.off('SIGTERM', resolve);
    if (watchStdin) {
      process.stdin.off('end', resolve);
      process.stdin.pause();
    }
  }
}

async function main() {
  const args = process.argv.slice(2);
  if (await runOfflineDiscovery(args)) return;
  const [entry, ...arguments_] = args;
  if (
    entry === 'history.replay' ||
    (entry === 'history' && arguments_[0] === 'replay')
  ) {
    globalThis.console = new Console(process.stderr);
    const { runOperatorReplay } = await import('./operator-replay.js');
    return runOperatorReplay(
      entry === 'history' ? arguments_.slice(1) : arguments_,
    );
  }

  if (entry === 'dev') {
    globalThis.console = new Console(process.stderr);
    const { runOperatorDevelopment } =
      await import('./operator-development.js');
    return runOperatorDevelopment(arguments_);
  }
  if (entry === 'auth') return runOperatorAuth(arguments_);
  if (entry === 'codec') {
    const { runCodecCommand } = await import('./operator-codec.js');
    process.exitCode = await runCodecCommand(arguments_);
    return;
  }
  if (entry === 'server' && arguments_[0] === 'start') {
    const { runOperatorHost } = await import('./operator-host.js');
    process.exitCode = await runOperatorHost(arguments_);
    return;
  }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: operatorFlags,
  });
  if (positionals.length === 0)
    throw new Error('Specify a command. Run temporal help for usage.');
  const command = positionals.join('.');
  if (values['include-credential-paths'] && command !== 'mcp.configuration')
    throw new Error(
      '--include-credential-paths only applies to mcp configuration.',
    );
  if (command === 'mcp' || command === 'doctor')
    globalThis.console = new Console(process.stderr);
  if (values.input !== undefined && values['request-file'] !== undefined)
    throw new Error('Specify either --input or --request-file.');
  if (values.output !== undefined && values.output !== 'json')
    throw new Error('Supported output format is json.');
  const settings = await resolveOperatorConnection({
    profile: values.profile,
    profilesFile: values['profiles-file'],
    address: values.address,
    namespace: values.namespace,
    context: values.context,
    tls: values.tls,
    cluster: values.cluster,
    bearerTokenFile: values['bearer-token-file'],
    oidcSessionFile: values['oidc-session-file'],
    codecEndpoint: values['codec-endpoint'],
    codecBearerTokenFile: values['codec-bearer-token-file'],
  });
  const timeout =
    values.timeout === undefined ? undefined : parseDuration(values.timeout);
  if (command === 'mcp.configuration' || command === 'mcp.check') {
    const { createMcpLaunchConfiguration, probeMcpReadiness } =
      await import('./mcp-bootstrap.js');
    const configuration = createMcpLaunchConfiguration(settings, 'temporal', {
      includeCredentialPaths:
        command === 'mcp.check' || values['include-credential-paths'],
      profilesFile: values['profiles-file'] && resolve(values['profiles-file']),
    });
    const args = [
      ...configuration.args,
      ...(values.timeout ? ['--timeout', values.timeout] : []),
      ...(values.module ? ['--module', resolve(values.module)] : []),
      ...(values['receipt-directory']
        ? ['--receipt-directory', resolve(values['receipt-directory'])]
        : []),
      ...(values['views-directory']
        ? ['--views-directory', resolve(values['views-directory'])]
        : []),
      ...(values['artifacts-directory']
        ? ['--artifacts-directory', resolve(values['artifacts-directory'])]
        : []),
    ];
    if (command === 'mcp.configuration') output({ ...configuration, args });
    else {
      const readiness = await probeMcpReadiness({
        command: process.execPath,
        args: [fileURLToPath(import.meta.url), ...args],
        namespace: settings.namespace,
        timeoutMs: timeout,
      });
      output(readiness);
      if (!readiness.ok) process.exitCode = 1;
    }
    return;
  }
  const { namespace } = settings;
  const scope = connectionContextSchema.parse({
    connectionId: settings.context,
    authorizationKey: randomUUID(),
  });
  const codec = configuredOperatorCodec(settings, scope, timeout);
  const dataConverter = codec
    ? { payloadCodecs: [createRemotePayloadCodec(codec)] }
    : undefined;
  const connection = Connection.lazy({
    address: settings.address,
    tls: settings.tls,
    // The operation envelope reports ambiguous dispatches to the caller for reconciliation.
    interceptors: [],
  });
  let host: TemporalOperatorOptions['host'];
  try {
    const client = new Client({ connection, namespace, dataConverter });
    const identity = 'temporal-operator';
    const options: TemporalOperatorOptions = values.module
      ? await (
          await import(pathToFileURL(resolve(values.module)).href)
        ).default({
          client,
          namespace,
          scope,
          identity,
        })
      : { identity };
    host = options.host;
    const receiptDirectory =
      values['receipt-directory'] ??
      options.receiptStore?.directory ??
      defaultReceiptDirectory();
    const receiptEndpoint = `${settings.tls ? 'grpcs' : 'grpc'}://${settings.address}${settings.bearerTokenFile || settings.oidcSessionFile ? '#bearer' : ''}`;
    if (dataConverter && options.dataConverter)
      throw new Error(
        'Configure the payload converter through either the Codec Server or the operator module.',
      );
    const { operations, executor } = createTemporalOperator(client, {
      ...options,
      receiptStore: {
        directory: receiptDirectory,
        endpoint: receiptEndpoint,
        principal: options.identity,
      },
      viewsDirectory: values['views-directory'] ?? options.viewsDirectory,
      artifactStore: values['artifacts-directory']
        ? {
            ...options.artifactStore,
            directory: values['artifacts-directory'],
            partition:
              options.artifactStore?.partition ??
              JSON.stringify([settings.address, settings.tls]),
          }
        : options.artifactStore,
      dataConverter: options.dataConverter ?? dataConverter,
      doctor:
        options.doctor ??
        ((namespace, context) =>
          diagnoseTemporalConnection({
            address: settings.address,
            tls: settings.tls,
            namespace,
            timeoutMs: timeout,
            signal: context.signal,
            readToken: () => readOperatorToken(settings),
            codec,
          })),
    });
    const request: RequestContext = {
      principal: options.identity,
      scope,
      authorize({ resource, operation }) {
        if (resource.connectionId !== scope.connectionId) return 'forbidden';
        if (operation.id === historyCompareOperation.descriptor.id)
          return 'allowed';
        const inScope =
          'namespace' in resource
            ? resource.namespace === namespace
            : settings.cluster;
        return inScope ? 'allowed' : 'forbidden';
      },
    };
    const execute = async (
      id: string,
      input: unknown,
      signal?: AbortSignal,
    ): Promise<OperatorEnvelope> => {
      // --timeout is the operation deadline, not a cancellation: the executor reports it as
      // DEADLINE_EXCEEDED and, for operations a worker must answer, says whether one is polling.
      const call = { signal, timeoutMs: timeout };
      // Doctor owns credential loading so it can report failures alongside independent checks.
      if (
        id === doctorOperation.descriptor.id ||
        id === historyCompareOperation.descriptor.id ||
        id === schemaOperation.descriptor.id ||
        id === 'plan.show' ||
        id === applicationManifestOperation.descriptor.id ||
        (id.startsWith('view.') && id !== 'view.run') ||
        id.startsWith('host.') ||
        id.startsWith('artifact.')
      )
        return executor.execute(id, input, scope, request, call);
      let token: string | undefined;
      try {
        token = await readOperatorToken(settings);
      } catch {
        return {
          version: protocolVersion,
          ok: false,
          error: {
            operationId: id,
            code: 'UNAUTHENTICATED',
            message: 'The Temporal access token could not be read.',
            outcome: 'not-dispatched',
            retry: 'do-not-retry',
          },
        };
      }
      const invoke = () =>
        token
          ? connection.withApiKey(token, () =>
              executor.execute(id, input, scope, request, call),
            )
          : executor.execute(id, input, scope, request, call);
      if (id !== 'workflow.start') return invoke();
      return runWithStartReceipt({
        input,
        context: scope.connectionId,
        namespace,
        // The receipt stops waiting at the same deadline the operation runs under.
        signal:
          timeout === undefined
            ? signal
            : signal
              ? AbortSignal.any([signal, AbortSignal.timeout(timeout)])
              : AbortSignal.timeout(timeout),
        invoke,
        endpoint: receiptEndpoint,
        directory: receiptDirectory,
        authenticated: token !== undefined,
      });
    };
    if (command === 'schema') {
      output(describeOperationSchemas(operations));
    } else if (command === 'doctor') {
      const result = await execute(doctorOperation.descriptor.id, {
        namespace,
      });
      if (!result.ok) {
        output(result);
        process.exitCode = 1;
      } else {
        const report = doctorOperation.output.parse(result.data);
        output(report);
        if (!report.ok) process.exitCode = 1;
      }
    } else if (command === 'mcp') {
      await serveOperator(operations, execute, namespace);
    } else {
      const input = await readOperatorInput(command, values, scope, namespace);
      const result = await execute(command, input);
      output(result);
      if (!result.ok) process.exitCode = 1;
      else if (
        host?.close &&
        (command === 'host.server.start' ||
          command === 'host.codec.start' ||
          command === 'host.dev.up')
      )
        await waitForHostShutdown(values['shutdown-on-stdin-close'] === true);
      else if (
        command === 'host.auth.login' &&
        input &&
        typeof input === 'object' &&
        'preset' in input &&
        typeof input.preset === 'string'
      )
        await host?.waitForLogin?.(input.preset);
    }
  } finally {
    try {
      await host?.close?.();
    } finally {
      await connection.close();
    }
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Operator failed.'}\n`,
  );
  process.exitCode = 1;
});

#!/usr/bin/env node
import { Client, Connection } from '@temporalio/client';
import { Console } from 'node:console';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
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
  readLocalFile,
  readOperatorToken,
  readText,
  resolveOperatorConnection,
} from './operator-configuration.js';
import { doctorOperation } from './doctor.js';
import { diagnoseTemporalConnection } from './server/doctor.js';
import { createRemotePayloadCodec } from './server/codec-server.js';
import {
  defaultReceiptDirectory,
  runWithStartReceipt,
} from './operator-receipts.js';
import type { OperatorEnvelope } from './operator-receipts.js';
import type { RequestContext } from './server/authorization.js';

const usage = `Usage: temporal <operation-id | schema | mcp | doctor | server | codec | auth | history replay> [options]
  --workflow-id ID          Workflow identifier for workflow start or describe
  --run-id ID               Exact run for workflow describe
  --workflow-type NAME      Workflow type for workflow start
  --task-queue NAME          Task queue for workflow start
  --request-id ID            Request identifier for workflow start
  --arguments JSON           JSON array of arguments for workflow start
  --input JSON               Operation input (default {})
  --request-file PATH        Operation input file, or - for stdin
  --profile NAME             Select a named connection profile
  --profiles-file PATH       Read connection profiles from this JSON file
  --codec-endpoint URL       HTTP Codec Server base URL
  --codec-bearer-token-file PATH  Read a credential for the configured Codec Server
  --address HOST:PORT        Temporal endpoint (default 127.0.0.1:7233)
  --tls / --no-tls          Set TLS with system trust
  --bearer-token-file PATH   Read a Temporal access token for each call
  --oidc-session-file PATH  Use an OIDC session created by temporal auth login
  --receipt-directory PATH  Persist workflow start receipts here
  --namespace NAME           Scope requests to a namespace (default default)
  --context NAME             Connection identifier (default local)
  --cluster                  Include connection-scoped operations
  --module PATH              Default-export a function returning gateway options
  --timeout DURATION         Set an operation deadline (for example 15s)
  --help                     Print usage`;

const output = (value: unknown) =>
  process.stdout.write(`${JSON.stringify(value)}\n`);
const maximumRequestBytes = 4 * 1024 * 1024;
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
    options: {
      'session-file': { type: 'string' },
      profile: { type: 'string' },
      'profiles-file': { type: 'string' },
      issuer: { type: 'string' },
      'client-id': { type: 'string' },
      address: { type: 'string' },
      tls: { type: 'boolean' },
      scopes: { type: 'string' },
      'callback-port': { type: 'string' },
    },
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
  const [entry, ...arguments_] = process.argv.slice(2);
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

  if (entry === 'auth') return runOperatorAuth(arguments_);
  if (entry === 'codec') {
    const { runCodecCommand } = await import('./operator-codec.js');
    process.exitCode = await runCodecCommand(arguments_);
    return;
  }
  if (entry === 'server') {
    const { runOperatorHost } = await import('./operator-host.js');
    process.exitCode = await runOperatorHost(arguments_);
    return;
  }
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    allowNegative: true,
    options: {
      profile: { type: 'string' },
      'shutdown-on-stdin-close': { type: 'boolean' },
      'profiles-file': { type: 'string' },
      'codec-endpoint': { type: 'string' },
      'codec-bearer-token-file': { type: 'string' },
      address: { type: 'string' },
      namespace: { type: 'string' },
      context: { type: 'string' },
      input: { type: 'string' },
      'request-file': { type: 'string' },
      'bearer-token-file': { type: 'string' },
      'oidc-session-file': { type: 'string' },
      'receipt-directory': { type: 'string' },
      'workflow-id': { type: 'string' },
      'run-id': { type: 'string' },
      'workflow-type': { type: 'string' },
      'task-queue': { type: 'string' },
      'request-id': { type: 'string' },
      arguments: { type: 'string' },
      output: { type: 'string' },
      timeout: { type: 'string' },
      tls: { type: 'boolean' },
      cluster: { type: 'boolean' },
      module: { type: 'string' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help || positionals.length === 0) {
    process.stdout.write(`${usage}\n`);
    return;
  }
  const command = positionals.join('.');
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
    if (dataConverter && options.dataConverter)
      throw new Error(
        'Configure the payload converter through either the Codec Server or the operator module.',
      );
    const { operations, executor } = createTemporalOperator(client, {
      ...options,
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
      authorize({ resource }) {
        if (resource.connectionId !== scope.connectionId) return 'forbidden';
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
      if (timeout !== undefined) {
        const deadline = AbortSignal.timeout(timeout);
        signal = signal ? AbortSignal.any([signal, deadline]) : deadline;
      }
      // Doctor owns credential loading so it can report failures alongside independent checks.
      if (
        id === doctorOperation.descriptor.id ||
        id === schemaOperation.descriptor.id ||
        id.startsWith('host.')
      )
        return executor.execute(id, input, scope, request, { signal });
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
              executor.execute(id, input, scope, request, { signal }),
            )
          : executor.execute(id, input, scope, request, { signal });
      if (id !== 'workflow.start') return invoke();
      return runWithStartReceipt({
        input,
        context: scope.connectionId,
        namespace,
        signal,
        invoke,
        endpoint: `${settings.tls ? 'grpcs' : 'grpc'}://${settings.address}${token ? '#bearer' : ''}`,
        directory: values['receipt-directory'] ?? defaultReceiptDirectory(),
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
      await serveOperator(operations, execute);
    } else {
      const requestFile = values['request-file'];
      const serialized =
        requestFile === '-'
          ? await readText(process.stdin, maximumRequestBytes)
          : requestFile
            ? await readLocalFile(requestFile, maximumRequestBytes)
            : (values.input ?? '{}');
      if (Buffer.byteLength(serialized) > maximumRequestBytes)
        throw new Error('Input exceeds the size limit.');
      let input: unknown;
      try {
        input = JSON.parse(serialized);
        const flags = [
          values['workflow-id'],
          values['run-id'],
          values['workflow-type'],
          values['task-queue'],
          values['request-id'],
          values.arguments,
        ];
        if (flags.some((value) => value !== undefined)) {
          if (values.input !== undefined || requestFile !== undefined)
            throw new Error('Specify JSON input or workflow flags.');
          const [
            workflowId,
            runId,
            workflowType,
            taskQueue,
            requestId,
            arguments_,
          ] = flags;
          if (command === 'workflow.start' && runId === undefined) {
            input = {
              namespace,
              workflowId,
              workflowType,
              taskQueue,
              requestId,
              arguments: {
                encoding: 'application',
                values: JSON.parse(arguments_ ?? '[]'),
              },
            };
          } else if (
            command === 'workflow.describe' &&
            flags.slice(2).every((value) => value === undefined)
          ) {
            input = {
              selector: {
                kind: runId ? 'workflow-execution' : 'workflow-chain',
                connectionId: scope.connectionId,
                namespace,
                workflowId,
                ...(runId ? { runId } : {}),
              },
            };
          } else
            throw new Error('Workflow flags do not apply to this command.');
        }
      } catch (error) {
        throw new Error(
          error instanceof SyntaxError
            ? 'Operation input must be valid JSON.'
            : (error as Error).message,
        );
      }
      const result = await execute(command, input);
      output(result);
      if (!result.ok) process.exitCode = 1;
      else if (
        host?.close &&
        (command === 'host.server.start' || command === 'host.codec.start')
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

#!/usr/bin/env node
import { Client, Connection } from '@temporalio/client';
import { Console } from 'node:console';
import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open } from 'node:fs/promises';
import { isIP } from 'node:net';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { describeOperations, serveOperator } from './operator-mcp.js';
import { protocolVersion } from './protocol.js';
import { connectionContextSchema, namespaceSchema } from './references.js';
import { createTemporalOperator } from './server/operator.js';
import type { TemporalOperatorOptions } from './server/operator.js';
import { runOperatorAuth, readOperatorOIDCToken } from './operator-auth.js';
import {
  defaultReceiptDirectory,
  runWithStartReceipt,
} from './operator-receipts.js';
import type { OperatorEnvelope } from './operator-receipts.js';
import type { RequestContext } from './server/authorization.js';

const usage = `Usage: temporal <operation-id | schema | mcp | server | codec | auth | history replay> [options]
  --workflow-id ID          Workflow identifier for workflow start or describe
  --run-id ID               Exact run for workflow describe
  --workflow-type NAME      Workflow type for workflow start
  --task-queue NAME          Task queue for workflow start
  --request-id ID            Request identifier for workflow start
  --arguments JSON           JSON array of arguments for workflow start
  --input JSON               Operation input (default {})
  --request-file PATH        Operation input file, or - for stdin
  --address HOST:PORT        Temporal endpoint (default 127.0.0.1:7233)
  --tls                      Use TLS with system trust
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
const maximumTokenBytes = 64 * 1024;

async function readLocalFile(path: string, limit: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const information = await file.stat();
    if (!information.isFile() || information.size > limit)
      throw new Error('Input requires a regular file within the size limit.');
    return await readText(file.createReadStream({ autoClose: false }), limit);
  } finally {
    await file.close();
  }
}

async function readText(stream: AsyncIterable<Buffer>, limit: number) {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of stream) {
    size += part.length;
    if (size > limit) throw new Error('Input exceeds the size limit.');
    parts.push(part);
  }
  return Buffer.concat(parts).toString('utf8');
}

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
    options: {
      address: { type: 'string', default: '127.0.0.1:7233' },
      namespace: { type: 'string', default: 'default' },
      context: { type: 'string', default: 'local' },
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
  if (command === 'mcp') globalThis.console = new Console(process.stderr);
  if (values.input !== undefined && values['request-file'] !== undefined)
    throw new Error('Specify either --input or --request-file.');
  const tokenFile = values['bearer-token-file'];
  const sessionFile = values['oidc-session-file'];
  if (tokenFile && sessionFile)
    throw new Error(
      'Specify either --bearer-token-file or --oidc-session-file.',
    );
  if (values.output !== undefined && values.output !== 'json')
    throw new Error('Supported output format is json.');
  const host = values.address.replace(/:\d+$/, '').replace(/^\[|\]$/g, '');
  if (
    (tokenFile || sessionFile) &&
    !values.tls &&
    !(host === '::1' || (isIP(host) === 4 && host.startsWith('127.')))
  )
    throw new Error('A bearer token requires TLS outside literal loopback.');
  const timeout =
    values.timeout === undefined ? undefined : parseDuration(values.timeout);
  const namespace = namespaceSchema.parse(values.namespace);
  const scope = connectionContextSchema.parse({
    connectionId: values.context,
    authorizationKey: randomUUID(),
  });
  const connection = Connection.lazy({
    address: values.address,
    tls: values.tls,
    // The operation envelope reports ambiguous dispatches to the caller for reconciliation.
    interceptors: [],
  });
  try {
    const client = new Client({ connection, namespace });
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
    const { operations, executor } = createTemporalOperator(client, options);
    const request: RequestContext = {
      principal: options.identity,
      scope,
      authorize({ resource }) {
        if (resource.connectionId !== scope.connectionId) return 'forbidden';
        const inScope =
          'namespace' in resource
            ? resource.namespace === namespace
            : values.cluster === true;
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
      let token: string | undefined;
      try {
        if (sessionFile)
          token = await readOperatorOIDCToken(
            sessionFile,
            values.address,
            values.tls === true,
          );
        if (tokenFile)
          token = (await readLocalFile(tokenFile, maximumTokenBytes)).trim();
        if (token !== undefined && !/^[A-Za-z0-9_~+./-]+=*$/.test(token))
          throw new Error();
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
        endpoint: `${values.tls ? 'grpcs' : 'grpc'}://${values.address}${token ? '#bearer' : ''}`,
        directory: values['receipt-directory'] ?? defaultReceiptDirectory(),
        authenticated: token !== undefined,
      });
    };
    if (command === 'schema') {
      output(describeOperations(operations));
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
    }
  } finally {
    await connection.close();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(
    `${error instanceof Error ? error.message : 'Operator failed.'}\n`,
  );
  process.exitCode = 1;
});

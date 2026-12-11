// Builds one long-lived gateway connection from a profile. The operator CLI wraps its connection
// in a callback that closes it on return, which suits a command and cannot back a server that
// holds connections across requests. This reproduces the same assembly (a lazy connection, a
// client, the data converter from the profile's codec, the operator, a per-call bearer token read
// and `connection.withApiKey`) and keeps the connection open until `close()`.

import { createHash, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Client, Connection } from '@temporalio/client';
import {
  doctorOperation,
  historyCompareOperation,
  projectStatusOperation,
  protocolVersion,
} from 'sempiternal-web';
import {
  configuredOperatorCodec,
  createRemotePayloadCodec,
  createTemporalOperator,
  defaultOperatorDirectory,
  diagnoseTemporalConnection,
  readOperatorTls,
  readOperatorToken,
  runWithStartReceipt,
  type OperationExecutor,
  type OperatorConnectionConfiguration,
  type RequestContext,
} from 'sempiternal-web/server';
import { localTrustPrincipal } from './authorization.js';
import { callBearer } from './oidc/call-bearer.js';
import type { ConnectionFactory, GatewayConnection } from './connections.js';
import { resolveProfile } from './profiles.js';

/**
 * Where receipts, saved views and artifacts live: `$TEMPORAL_UI_DATA_DIRECTORY`, or the operating
 * system's per-user data directory plus `temporal-ui`, with one subdirectory per connection id.
 */
export function dataDirectoryFor(
  connectionId: string,
  environment: NodeJS.ProcessEnv = process.env,
): string {
  const base =
    environment.TEMPORAL_UI_DATA_DIRECTORY ??
    join(
      process.platform === 'darwin' || process.platform === 'win32'
        ? defaultOperatorDirectory().replace(/temporal-toolkit$/, '')
        : (environment.XDG_DATA_HOME ?? join(homedir(), '.local', 'share')),
      'temporal-ui',
    );
  return join(base, encodeURIComponent(connectionId));
}

/** Operations whose handlers read their own credentials or need none, so no token is read for them. */
const ownsCredentials = (id: string) =>
  id === doctorOperation.descriptor.id ||
  id === historyCompareOperation.descriptor.id ||
  id === 'connection.schema' ||
  id === 'plan.show' ||
  id === 'application.describe' ||
  (id.startsWith('view.') && id !== 'view.run') ||
  id.startsWith('host.') ||
  id === 'receipt.inspect-write' ||
  id.startsWith('artifact.');

export const createOperatorFactory = (
  environment: NodeJS.ProcessEnv = process.env,
): ConnectionFactory => {
  return async (id) => {
    let settings: OperatorConnectionConfiguration;
    try {
      settings = await resolveProfile(id, environment);
    } catch {
      return undefined;
    }
    return openConnection(id, settings, environment);
  };
};

async function openConnection(
  id: string,
  settings: OperatorConnectionConfiguration,
  environment: NodeJS.ProcessEnv,
): Promise<GatewayConnection> {
  const scope = { connectionId: id, authorizationKey: randomUUID() };
  const codec = configuredOperatorCodec(
    { ...settings, context: id },
    scope,
    undefined,
  );
  const dataConverter = codec
    ? { payloadCodecs: [createRemotePayloadCodec(codec)] }
    : undefined;
  const tls = await readOperatorTls(settings);
  const connection = Connection.lazy({
    address: settings.address,
    tls,
    interceptors: [],
  });
  const directory = dataDirectoryFor(id, environment);
  await mkdir(directory, { recursive: true });
  const receiptDirectory = join(directory, 'receipts');
  const tlsIdentity =
    typeof tls === 'object'
      ? createHash('sha256')
          .update(
            JSON.stringify([
              tls.serverNameOverride,
              tls.serverRootCACertificate?.toString(),
              tls.clientCertPair?.crt.toString(),
            ]),
          )
          .digest('hex')
      : undefined;
  const receiptEndpoint = `${settings.tls ? 'grpcs' : 'grpc'}://${settings.address}${settings.bearerTokenFile || settings.oidcSessionFile ? '#bearer' : ''}${tlsIdentity ? `#tls-${tlsIdentity}` : ''}`;
  const client = new Client({
    connection,
    namespace: settings.namespace,
    dataConverter,
  });
  const { executor: operatorExecutor } = createTemporalOperator(client, {
    identity: 'temporal-ui',
    receiptStore: {
      directory: receiptDirectory,
      endpoint: receiptEndpoint,
      principal: localTrustPrincipal,
    },
    viewsDirectory: join(directory, 'views'),
    artifactStore: {
      directory: join(directory, 'artifacts'),
      partition: JSON.stringify(
        tlsIdentity
          ? [settings.address, settings.tls, tlsIdentity]
          : [settings.address, settings.tls],
      ),
    },
    dataConverter,
    doctor: (namespace, context) =>
      diagnoseTemporalConnection({
        address: settings.address,
        tls,
        namespace,
        signal: context.signal,
        readToken: async () =>
          callBearer.getStore() ?? readOperatorToken(settings),
        codec,
      }),
  });

  const executor: OperationExecutor = {
    descriptor: operatorExecutor.descriptor,
    async execute(operationId, input, claimedScope, request, call) {
      if (ownsCredentials(operationId))
        return operatorExecutor.execute(
          operationId,
          input,
          claimedScope,
          request,
          call,
        );
      let token: string | undefined;
      try {
        // A signed-in session's bearer (OIDC) comes first; otherwise the profile's own credential.
        token = callBearer.getStore() ?? (await readOperatorToken(settings));
      } catch {
        if (operationId === projectStatusOperation.descriptor.id) {
          const limited: RequestContext = {
            ...request,
            authorize: (check) =>
              check.operation.id === operationId ||
              check.operation.id === doctorOperation.descriptor.id
                ? request.authorize(check)
                : 'unauthenticated',
          };
          return operatorExecutor.execute(
            operationId,
            input,
            claimedScope,
            limited,
            call,
          );
        }
        return {
          version: protocolVersion,
          ok: false,
          error: {
            operationId,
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
              operatorExecutor.execute(
                operationId,
                input,
                claimedScope,
                request,
                call,
              ),
            )
          : operatorExecutor.execute(
              operationId,
              input,
              claimedScope,
              request,
              call,
            );
      if (operationId !== 'workflow.start') return invoke();
      const namespace = (input as { namespace?: unknown } | null)?.namespace;
      return runWithStartReceipt({
        input,
        context: id,
        namespace:
          typeof namespace === 'string' ? namespace : settings.namespace,
        signal: call?.signal,
        invoke,
        endpoint: receiptEndpoint,
        directory: receiptDirectory,
        authenticated: token !== undefined,
      });
    },
  };

  return {
    id,
    settings,
    executor,
    close: () => connection.close(),
  };
}

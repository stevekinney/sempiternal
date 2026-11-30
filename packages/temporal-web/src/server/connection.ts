import { createRequire } from 'node:module';
import { isIP } from 'node:net';
import { checkServerIdentity } from 'node:tls';
import type { PeerCertificate } from 'node:tls';
import { Client, Connection } from '@temporalio/client';
import type { ConnectionOptions } from '@temporalio/client';
import type { CallContext } from './execute.js';

export type TemporalConnection = Pick<Client, 'workflowService'> & {
  connection: Pick<Connection, 'withAbortSignal' | 'withDeadline'>;
};

/**
 * The TLS ServerName sent to a Temporal endpoint addressed by an IP literal.
 * SNI cannot carry an IP address (RFC 6066), and Node.js 26 rejects one, so
 * the connection sends this reserved name (RFC 6761) and verifies the
 * certificate against the IP address instead.
 */
const ipLiteralServerName = 'ip-address.invalid';

type ChannelCredentials = NonNullable<ConnectionOptions['credentials']>;
type GrpcCredentials = {
  credentials: {
    createSsl(
      rootCertificates: Buffer | null,
      privateKey: Buffer | null,
      certificateChain: Buffer | null,
      verifyOptions: {
        checkServerIdentity: (
          hostname: string,
          certificate: PeerCertificate,
        ) => Error | undefined;
      },
    ): ChannelCredentials;
  };
};

let temporalGrpc: GrpcCredentials | undefined;

/** Channel credentials must come from the grpc-js copy that @temporalio/client constructs channels with. */
function grpcForTemporalClient() {
  temporalGrpc ??= createRequire(
    createRequire(import.meta.url).resolve('@temporalio/client'),
  )('@grpc/grpc-js') as GrpcCredentials;
  return temporalGrpc;
}

function addressHost(address: string | undefined) {
  if (!address) return undefined;
  const bracketed = /^\[([^\]]+)\](?::\d+)?$/.exec(address);
  if (bracketed) return bracketed[1];
  return /^([^:]+)(?::\d+)?$/.exec(address)?.[1];
}

function buffer(value: Buffer | Uint8Array | string | undefined) {
  return value === undefined ? null : Buffer.from(value);
}

/**
 * Create a lazy Temporal connection. For TLS to an IP-literal address, or to an
 * IP-literal `serverNameOverride`, it builds the TLS credentials itself so that
 * grpc-js never passes the IP address to Node.js as the ServerName. Every other
 * connection is passed to `Connection.lazy` unchanged.
 */
export function lazyTemporalConnection(options: ConnectionOptions = {}) {
  if (options.credentials) return Connection.lazy(options);
  // Mirror the SDK: an API key implies TLS unless `tls` is set explicitly.
  const tls = options.tls ?? (options.apiKey !== undefined ? true : undefined);
  if (!tls) return Connection.lazy(options);
  const configuration = typeof tls === 'object' ? tls : {};
  const identity =
    configuration.serverNameOverride ?? addressHost(options.address);
  if (!identity || !isIP(identity)) return Connection.lazy(options);
  const { tls: _tls, apiKey, ...rest } = options;
  const credentials = grpcForTemporalClient().credentials.createSsl(
    buffer(configuration.serverRootCACertificate),
    buffer(configuration.clientCertPair?.key),
    buffer(configuration.clientCertPair?.crt),
    {
      checkServerIdentity: (_serverName, certificate) =>
        checkServerIdentity(identity, certificate),
    },
  );
  const connection = Connection.lazy({
    ...rest,
    credentials,
    channelArgs: {
      ...rest.channelArgs,
      'grpc.ssl_target_name_override': ipLiteralServerName,
      ...(configuration.serverNameOverride
        ? { 'grpc.default_authority': configuration.serverNameOverride }
        : {}),
    },
  });
  if (apiKey) connection.setApiKey(apiKey);
  return connection;
}

/** Create a Temporal connection with `lazyTemporalConnection` and wait until it is ready. */
export async function connectTemporalConnection(
  options: ConnectionOptions = {},
) {
  const connection = lazyTemporalConnection(options);
  try {
    await connection.ensureConnected();
  } catch (error) {
    await connection.close();
    throw error;
  }
  return connection;
}

/** Own a connection and close it at the host's shutdown boundary. */
export async function connectTemporal(options: ConnectionOptions) {
  const connection = await connectTemporalConnection({
    interceptors: [],
    ...options,
  });
  const client = new Client({ connection });
  return { client, connection, close: () => connection.close() };
}

/** Propagate this operation's cancellation and deadline into SDK calls. */
export function scopedCall<T>(
  connection: TemporalConnection['connection'],
  context: CallContext,
  call: () => Promise<T>,
) {
  return connection.withDeadline(context.deadline, () =>
    connection.withAbortSignal(context.signal, call),
  );
}

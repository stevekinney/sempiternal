import { createConnection, isIP } from 'node:net';
import type { Socket } from 'node:net';
import { checkServerIdentity, connect as connectTLS } from 'node:tls';
import type { TLSConfig } from '@temporalio/client';
import type { createHttpCodec } from '../codecs.js';
import type { DoctorCheck, DoctorReport } from '../doctor.js';
import { TemporalOperationError } from '../protocol.js';
import { isLiteralLoopback } from '../operator-configuration.js';
import { lazyTemporalConnection } from './connection.js';

export type DoctorConnectionOptions = {
  address: string;
  tls: boolean | TLSConfig;
  namespace: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  readToken?: () => Promise<string | undefined>;
  codec?: Pick<ReturnType<typeof createHttpCodec>, 'encode' | 'decode'>;
};

const pass = (message: string): DoctorCheck => ({ status: 'pass', message });
const skip = (message: string): DoctorCheck => ({ status: 'skip', message });
const fail = (code: string, message: string): DoctorCheck => ({
  status: 'fail',
  code,
  message,
});
const blocked = skip('A prerequisite check failed.');

function addressParts(address: string) {
  const parts = /^(?:\[([^\]]+)\]|([^:\s/?#]+))(?::(\d+))?$/.exec(address);
  const host = parts?.[1] ?? parts?.[2];
  const port = Number(parts?.[3] ?? 7233);
  return host && Number.isInteger(port) && port >= 1 && port <= 65535
    ? { host, port }
    : undefined;
}

async function abortable<T>(signal: AbortSignal, operation: () => Promise<T>) {
  signal.throwIfAborted();
  const { promise, reject } = Promise.withResolvers<never>();
  const stop = () => reject(signal.reason);
  signal.addEventListener('abort', stop, { once: true });
  try {
    return await Promise.race([operation(), promise]);
  } finally {
    signal.removeEventListener('abort', stop);
  }
}

async function probeSocket(
  socket: Socket,
  readyEvent: 'connect' | 'secureConnect',
  signal: AbortSignal,
) {
  try {
    await abortable(
      signal,
      () =>
        new Promise<void>((resolve, reject) => {
          socket.once(readyEvent, resolve);
          socket.once('error', reject);
        }),
    );
  } finally {
    socket.destroy();
  }
}

function statusCode(error: unknown) {
  return error && typeof error === 'object' && 'code' in error
    ? error.code
    : undefined;
}

async function checkCodec(
  options: DoctorConnectionOptions,
  signal: AbortSignal,
) {
  if (!options.codec) return skip('No Codec Server configured.');
  try {
    const probe = {
      metadata: { encoding: 'anNvbi9wbGFpbg==' },
      data: 'InRlbXBvcmFsLWRvY3RvciI=',
    };
    const encoded = await abortable(signal, () =>
      options.codec!.encode([probe], signal),
    );
    const decoded = await abortable(signal, () =>
      options.codec!.decode(encoded, signal),
    );
    if (
      encoded.length !== 1 ||
      decoded.length !== 1 ||
      decoded[0]?.data !== probe.data ||
      decoded[0]?.metadata?.encoding !== probe.metadata.encoding
    )
      return fail(
        'CODEC_MISMATCH',
        'The Codec Server did not preserve the synthetic payload.',
      );
    return pass('The Codec Server encoded and decoded a synthetic payload.');
  } catch (error) {
    return fail(
      error instanceof TemporalOperationError
        ? error.detail.code
        : signal.aborted
          ? 'DEADLINE_EXCEEDED'
          : 'CODEC_UNAVAILABLE',
      'The Codec Server could not encode and decode a synthetic payload.',
    );
  }
}

async function checkTemporal(
  options: DoctorConnectionOptions,
  deadline: () => AbortSignal,
): Promise<Omit<DoctorReport['checks'], 'codec'>> {
  let connectivity: DoctorCheck;
  let tls: DoctorCheck = skip('TLS is disabled for this connection.');
  const endpoint = addressParts(options.address);
  try {
    if (!endpoint) throw new Error('Invalid address.');
    await probeSocket(createConnection(endpoint), 'connect', deadline());
    connectivity = pass('The Temporal endpoint accepted a TCP connection.');
  } catch {
    return {
      connectivity: fail(
        'CONNECTIVITY',
        'Could not connect to the Temporal endpoint.',
      ),
      tls: options.tls ? blocked : tls,
      auth: blocked,
      namespace: blocked,
    };
  }

  if (options.tls) {
    try {
      const configuration =
        typeof options.tls === 'object' ? options.tls : undefined;
      const serverName = configuration?.serverNameOverride ?? endpoint!.host;
      const socket = connectTLS({
        ...endpoint!,
        servername: isIP(serverName) ? undefined : serverName,
        ca:
          configuration?.serverRootCACertificate &&
          Buffer.from(configuration.serverRootCACertificate),
        cert:
          configuration?.clientCertPair &&
          Buffer.from(configuration.clientCertPair.crt),
        key:
          configuration?.clientCertPair &&
          Buffer.from(configuration.clientCertPair.key),
        rejectUnauthorized: true,
        checkServerIdentity: (_, certificate) =>
          checkServerIdentity(serverName, certificate),
        ALPNProtocols: ['h2'],
      });
      await probeSocket(socket, 'secureConnect', deadline());
      if (socket.alpnProtocol !== 'h2') throw new Error('No HTTP/2 ALPN.');
      tls = pass('TLS certificate, identity, and HTTP/2 negotiation verified.');
    } catch {
      return {
        connectivity,
        tls: fail(
          'TLS_HANDSHAKE',
          'TLS handshake, certificate verification, or HTTP/2 negotiation failed.',
        ),
        auth: blocked,
        namespace: blocked,
      };
    }
  }

  let token: string | undefined;
  try {
    token = await abortable(deadline(), async () => options.readToken?.());
  } catch {
    return {
      connectivity,
      tls,
      auth: fail(
        'CREDENTIAL_UNAVAILABLE',
        'Could not obtain the configured Temporal credential.',
      ),
      namespace: blocked,
    };
  }

  if (token && !options.tls && !isLiteralLoopback(endpoint!.host)) {
    return {
      connectivity,
      tls,
      namespace: blocked,
      auth: fail(
        'TLS_REQUIRED',
        'A Temporal credential requires TLS outside literal loopback.',
      ),
    };
  }

  const connection = lazyTemporalConnection({
    address: options.address,
    tls: options.tls,
    apiKey: token,
    interceptors: [],
  });
  const boundedCall = <T>(call: () => Promise<T>) =>
    connection.withAbortSignal(deadline(), call);
  const unauthorized = fail(
    'UNAUTHENTICATED',
    'Temporal rejected authentication for the probe.',
  );
  try {
    try {
      await boundedCall(() => connection.workflowService.getSystemInfo({}));
    } catch (error) {
      const code = statusCode(error);
      if (code === 16)
        return {
          connectivity,
          tls,
          auth: unauthorized,
          namespace: blocked,
        };
      if (code !== 12 && code !== 7)
        return {
          connectivity: fail(
            'TEMPORAL_UNAVAILABLE',
            'The endpoint did not answer a Temporal gRPC probe.',
          ),
          tls,
          auth: blocked,
          namespace: blocked,
        };
    }
    try {
      await boundedCall(() =>
        connection.workflowService.describeNamespace({
          namespace: options.namespace,
        }),
      );
      return {
        connectivity,
        tls,
        auth: pass(
          token ||
            (typeof options.tls === 'object' && options.tls.clientCertPair)
            ? 'The namespace probe succeeded with the configured credential.'
            : 'The namespace probe succeeded without credentials.',
        ),
        namespace: pass('The requested namespace is accessible.'),
      };
    } catch (error) {
      const code = statusCode(error);
      if (code === 16)
        return { connectivity, tls, auth: unauthorized, namespace: blocked };
      const auth = skip(
        'The namespace probe did not confirm credential acceptance.',
      );
      const namespace =
        code === 7
          ? fail(
              'FORBIDDEN',
              'Temporal denied access to the requested namespace.',
            )
          : code === 5
            ? fail(
                'NAMESPACE_NOT_FOUND',
                'The requested namespace was not found.',
              )
            : fail(
                'NAMESPACE_UNAVAILABLE',
                'Temporal did not complete the namespace probe.',
              );
      return { connectivity, tls, auth, namespace };
    }
  } finally {
    await connection.close();
  }
}

/** Check a trusted Temporal connection and optional codec without returning raw errors or secrets. */
export async function diagnoseTemporalConnection(
  options: DoctorConnectionOptions,
): Promise<DoctorReport> {
  function deadline() {
    const timeout = AbortSignal.timeout(
      Math.max(1, Math.min(options.timeoutMs ?? 5_000, 60_000)),
    );
    return options.signal
      ? AbortSignal.any([options.signal, timeout])
      : timeout;
  }
  const [target, codec] = await Promise.all([
    checkTemporal(options, deadline),
    checkCodec(options, deadline()),
  ]);
  options.signal?.throwIfAborted();
  const checks = { ...target, codec };
  return {
    ok: Object.values(checks).every(({ status }) => status !== 'fail'),
    checks,
  };
}

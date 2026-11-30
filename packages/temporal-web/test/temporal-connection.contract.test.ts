import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createSecureServer } from 'node:http2';
import type { ServerHttp2Stream } from 'node:http2';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';
import type { TLSSocket } from 'node:tls';
import { promisify } from 'node:util';
import { lazyTemporalConnection } from '../src/server/connection.js';

const execute = promisify(execFile);
let directory: string;

/** Create a self-signed certificate that is valid for exactly one IP address. */
async function certificate(address: string) {
  const name = join(directory, address);
  await writeFile(
    `${name}.cnf`,
    `[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=extensions\n[dn]\nCN=${address}\n[extensions]\nsubjectAltName=IP:${address}\nbasicConstraints=critical,CA:true\n`,
  );
  await execute('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-keyout',
    `${name}.key`,
    '-out',
    `${name}.crt`,
    '-config',
    `${name}.cnf`,
  ]);
  return {
    key: await readFile(`${name}.key`),
    crt: await readFile(`${name}.crt`),
  };
}

/** Answer every gRPC call with UNIMPLEMENTED after recording what reached the server. */
async function grpcServer(identity: { key: Buffer; crt: Buffer }) {
  const seen: {
    serverName: string | false | null | undefined;
    authorization: unknown;
  }[] = [];
  const server = createSecureServer({
    key: identity.key,
    cert: identity.crt,
    allowHTTP1: false,
  });
  server.on('stream', (stream: ServerHttp2Stream, headers) => {
    seen.push({
      serverName: (stream.session?.socket as TLSSocket | undefined)?.servername,
      authorization: headers.authorization,
    });
    // A trailers-only gRPC response: one HEADERS frame that ends the stream.
    stream.respond(
      {
        ':status': 200,
        'content-type': 'application/grpc',
        'grpc-status': '12',
        'grpc-message': 'probe',
      },
      { endStream: true },
    );
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as AddressInfo;
  return {
    address: `127.0.0.1:${port}`,
    seen,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

async function probe(connection: ReturnType<typeof lazyTemporalConnection>) {
  try {
    await connection.withDeadline(Date.now() + 5000, () =>
      connection.workflowService.getSystemInfo({}),
    );
    return 'answered';
  } catch (error) {
    return (error as { code?: number }).code;
  } finally {
    await connection.close();
  }
}

let trusted: { key: Buffer; crt: Buffer };
let otherAddress: { key: Buffer; crt: Buffer };

before(async () => {
  directory = await mkdtemp(join(tmpdir(), 'temporal-connection-'));
  [trusted, otherAddress] = await Promise.all([
    certificate('127.0.0.1'),
    certificate('127.0.0.2'),
  ]);
});

after(async () => {
  await rm(directory, { recursive: true, force: true });
});

test('a TLS connection to an IP address verifies the address and sends no IP ServerName', async () => {
  const server = await grpcServer(trusted);
  try {
    const status = await probe(
      lazyTemporalConnection({
        address: server.address,
        tls: { serverRootCACertificate: trusted.crt },
        apiKey: 'probe-token',
        interceptors: [],
      }),
    );
    assert.equal(status, 12);
    assert.deepEqual(server.seen, [
      { serverName: 'ip-address.invalid', authorization: 'Bearer probe-token' },
    ]);
  } finally {
    await server.close();
  }
});

test('an API key alone still implies TLS for an IP address', async () => {
  const server = await grpcServer(trusted);
  try {
    const status = await probe(
      lazyTemporalConnection({
        address: server.address,
        apiKey: 'probe-token',
        interceptors: [],
      }),
    );
    // No root certificate was supplied, so the system trust store rejects the self-signed server.
    assert.equal(status, 14);
    assert.deepEqual(server.seen, []);
  } finally {
    await server.close();
  }
});

test('a certificate for a different IP address is rejected', async () => {
  const server = await grpcServer(otherAddress);
  try {
    const status = await probe(
      lazyTemporalConnection({
        address: server.address,
        tls: { serverRootCACertificate: otherAddress.crt },
        interceptors: [],
      }),
    );
    assert.equal(status, 14);
    assert.deepEqual(server.seen, []);
  } finally {
    await server.close();
  }
});

test('a certificate from an untrusted authority is rejected', async () => {
  const server = await grpcServer(trusted);
  try {
    const status = await probe(
      lazyTemporalConnection({
        address: server.address,
        tls: { serverRootCACertificate: otherAddress.crt },
        interceptors: [],
      }),
    );
    assert.equal(status, 14);
    assert.deepEqual(server.seen, []);
  } finally {
    await server.close();
  }
});

test('an IP serverNameOverride is the identity that gets verified', async () => {
  const server = await grpcServer(trusted);
  try {
    const status = await probe(
      lazyTemporalConnection({
        address: server.address,
        tls: {
          serverRootCACertificate: trusted.crt,
          serverNameOverride: '127.0.0.2',
        },
        interceptors: [],
      }),
    );
    assert.equal(status, 14);
    assert.deepEqual(server.seen, []);
  } finally {
    await server.close();
  }
});

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { createConnection, isIP, type Socket } from 'node:net';
import { createServer, type TlsOptions } from 'node:tls';

const execute = promisify(execFile);

/** Generate a short-lived, test-owned certificate for an exact DNS name or IP. */
export async function createFixtureCertificate(
  directory: string,
  name: string,
) {
  const configuration = join(directory, `${name}.cnf`);
  const cert = join(directory, `${name}.pem`);
  const key = join(directory, `${name}.key`);
  await writeFile(
    configuration,
    `[req]\ndistinguished_name=dn\nprompt=no\nx509_extensions=extensions\n[dn]\nCN=${name}\n[extensions]\nsubjectAltName=${isIP(name) ? 'IP' : 'DNS'}:${name}\nbasicConstraints=critical,CA:true\n`,
  );
  await execute('openssl', [
    'req',
    '-x509',
    '-newkey',
    'rsa:2048',
    '-nodes',
    '-days',
    '1',
    '-config',
    configuration,
    '-keyout',
    key,
    '-out',
    cert,
  ]);
  return { cert, key };
}

/** Expose a real Temporal endpoint through a test-owned TLS listener. */
export async function withTlsForwarder<Result>(
  upstream: string,
  options: TlsOptions,
  use: (address: string) => Promise<Result>,
) {
  const sockets = new Set<Socket>();
  const listener = createServer(
    { ...options, ALPNProtocols: ['h2'] },
    (incoming) => {
      const outgoing = createConnection(
        Number(upstream.split(':').at(-1)),
        '127.0.0.1',
      );
      outgoing.on('error', () => incoming.destroy());
      incoming.on('error', () => outgoing.destroy());
      incoming.once('close', () => outgoing.destroy());
      outgoing.once('close', () => incoming.destroy());
      incoming.pipe(outgoing);
      outgoing.pipe(incoming);
    },
  );
  listener.on('connection', (socket) => {
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });
  try {
    await new Promise<void>((resolve, reject) => {
      listener.once('error', reject);
      listener.listen(0, '127.0.0.1', resolve);
    });
    const endpoint = listener.address();
    assert.ok(endpoint && typeof endpoint !== 'string');
    return await use(`127.0.0.1:${endpoint.port}`);
  } finally {
    for (const socket of sockets) socket.destroy();
    if (listener.listening)
      await new Promise<void>((resolve) => listener.close(() => resolve()));
  }
}

import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { chooseLoopbackPort, firstPort, lastPort } from './loopback-port.ts';

async function listenOn(port: number) {
  const server = createServer();
  const listening = once(server, 'listening');
  server.listen(port, '127.0.0.1');
  await listening;
  return server;
}

test('chooses different ports below the range the system hands out', async () => {
  const ports = await Promise.all([
    chooseLoopbackPort(),
    chooseLoopbackPort(),
    chooseLoopbackPort(),
  ]);
  assert.equal(new Set(ports).size, 3);
  for (const port of ports) {
    assert.ok(port >= firstPort && port <= lastPort, String(port));
    const server = await listenOn(port);
    server.close();
  }
  assert.equal(firstPort, 20_000);
  assert.equal(lastPort, 32_767);
});

test('passes over a port that is in use', async () => {
  const occupied = await listenOn(0);
  const free = await listenOn(0);
  const [taken, next] = [occupied, free].map((server) => {
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    return address.port;
  }) as [number, number];
  const closed = once(free, 'close');
  free.close();
  await closed;
  try {
    assert.equal(await chooseLoopbackPort([taken, next]), next);
    await assert.rejects(chooseLoopbackPort([taken]), /No free loopback port/);
  } finally {
    occupied.close();
  }
});

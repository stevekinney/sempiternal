import { randomInt } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';

// Linux hands out ports from 32768 and macOS from 49152 when a listener asks for port 0, so a
// server started after one of these is chosen cannot be given it.
export const firstPort = 20_000;
export const lastPort = 32_767;

const issued = new Set<number>();

/** Every port of the range once, from a random start so that two processes rarely agree. */
function* candidatePorts() {
  const size = lastPort - firstPort + 1;
  const start = randomInt(size);
  for (let step = 0; step < size; step++)
    yield firstPort + ((start + step) % size);
}

async function canListen(port: number) {
  const server = createServer();
  try {
    const listening = once(server, 'listening');
    server.listen(port, '127.0.0.1');
    await listening;
  } catch (error) {
    const { code } = error as NodeJS.ErrnoException;
    if (code === 'EADDRINUSE' || code === 'EACCES') return false;
    throw error;
  }
  const closed = once(server, 'close');
  server.close();
  await closed;
  return true;
}

/** Choose a free loopback port for a server that must be told its port before it starts. */
export async function chooseLoopbackPort(
  candidates: Iterable<number> = candidatePorts(),
): Promise<number> {
  for (const port of candidates) {
    if (issued.has(port)) continue;
    // Taken before the check waits, so two calls at once never return the same port.
    issued.add(port);
    if (await canListen(port)) return port;
  }
  throw new Error('No free loopback port.');
}

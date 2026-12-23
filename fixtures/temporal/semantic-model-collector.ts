import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { readSemanticEvent } from '@lostgradient/backchannel/semantic-events-v2';
import type { SemanticEvent, SemanticEventV2 } from 'sempiternal-web/server';

/** The transport accepts HTTPS only, so a fixture forwards its request to the loopback receiver. */
export const collectorEndpoint = 'https://fixture.invalid/semantic';

export function forwardTo(url: string): typeof globalThis.fetch {
  return (_endpoint, request) => fetch(url, request);
}

/**
 * A loopback receiver. It reads every event with the released reader, stores each event ID once,
 * and keeps the raw requests.
 */
export async function startCollector() {
  const requests: { headers: IncomingHttpHeaders; body: string }[] = [];
  const stored = new Map<string, SemanticEvent | SemanticEventV2>();
  const behavior = { unavailable: false, loseNextAcknowledgement: false };
  const server = createServer((request, response) => {
    let body = '';
    request.setEncoding('utf8').on('data', (chunk) => (body += chunk));
    request.on('end', () => {
      requests.push({ headers: request.headers, body });
      if (behavior.unavailable) {
        response.writeHead(503).end();
        return;
      }
      const { events } = JSON.parse(body) as { events: unknown[] };
      const read = events.map((event) => readSemanticEvent(event));
      if (!read.every((result) => result.ok)) {
        response.writeHead(422).end();
        return;
      }
      const acknowledgements = read.map(({ event }) => {
        const previous = stored.get(event.eventId);
        stored.set(event.eventId, event);
        return {
          eventId: event.eventId,
          status: previous ? 'duplicate' : 'accepted',
        };
      });
      if (behavior.loseNextAcknowledgement) {
        behavior.loseNextAcknowledgement = false;
        request.socket.destroy();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ version: 1, acknowledgements }));
    });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const url = `http://127.0.0.1:${address.port}/semantic`;
  return {
    url,
    behavior,
    requests,
    events: () => [...stored.values()],
    async [Symbol.asyncDispose]() {
      server.closeAllConnections();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

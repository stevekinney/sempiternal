import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  createNativeSemanticTransport,
  type SemanticEvent,
  type SemanticTransportLoss,
} from '../src/server/index.js';

function event(sequence: number): SemanticEvent {
  return {
    version: 1,
    eventId: `fixture-${sequence}`,
    streamId: 'fixture-stream',
    observationId: String(sequence),
    sequence,
    observedAt: '2026-12-08T13:00:00.000Z',
    phase: 'committed',
    kind: 'tool',
    identity: {
      execution: {
        kind: 'execution',
        engine: 'temporal',
        reference: {
          kind: 'workflow-execution',
          connectionId: 'fixture',
          namespace: 'default',
          workflowId: 'fixture-flow',
          runId: '01a25560-1b7e-7ee0-a2c8-479b54d1e1d8',
        },
      },
    },
    observation: { name: 'fixture-tool', outcome: 'succeeded' },
  };
}

const endpoint = 'https://fixture.invalid/ingest';
const token = 'fixture-token';

function acknowledgement(body: string, status: 'accepted' | 'duplicate') {
  const { events } = JSON.parse(body) as { events: SemanticEvent[] };
  return Response.json({
    version: 1,
    acknowledgements: events.map(({ eventId }) => ({ eventId, status })),
  });
}

test('authenticates and retries the exact batch after a response is lost', async () => {
  const bodies: string[] = [];
  const transport = createNativeSemanticTransport({
    endpoint,
    token,
    retryDelayMs: 0,
    onLoss: () => assert.fail('no telemetry loss expected'),
    async fetch(url, request) {
      assert.equal(url, endpoint);
      assert.equal(
        new Headers(request?.headers).get('authorization'),
        `Bearer ${token}`,
      );
      const body = String(request?.body);
      bodies.push(body);
      if (bodies.length === 1)
        throw new TypeError('connection closed after commit');
      return acknowledgement(body, 'duplicate');
    },
  });
  assert.equal(transport.accept(event(1)), true);
  assert.equal(transport.accept(event(1)), true);
  assert.equal(transport.accept(event(2)), true);
  assert.deepEqual(await transport.flush(), {
    delivered: 2,
    dropped: 0,
    remaining: 0,
  });
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0], bodies[1]);
  assert.deepEqual(
    (JSON.parse(bodies[0]!) as { events: SemanticEvent[] }).events,
    [event(1), event(2)],
  );
});

test('bounds queued records and shares one concurrent flush', async () => {
  const batches: number[] = [];
  const losses: [SemanticTransportLoss, number][] = [];
  const transport = createNativeSemanticTransport({
    endpoint,
    token,
    onLoss: (reason, count) => losses.push([reason, count]),
    async fetch(_url, request) {
      const body = String(request?.body);
      batches.push(
        (JSON.parse(body) as { events: SemanticEvent[] }).events.length,
      );
      return acknowledgement(body, 'accepted');
    },
  });
  for (let index = 1; index <= 128; index++)
    assert.equal(transport.accept(event(index)), true);
  assert.equal(transport.accept(event(129)), false);
  const flush = transport.flush();
  assert.equal(transport.flush(), flush);
  assert.deepEqual(await flush, { delivered: 64, dropped: 0, remaining: 64 });
  assert.deepEqual(await transport.flush(), {
    delivered: 64,
    dropped: 0,
    remaining: 0,
  });
  assert.deepEqual(batches, [64, 64]);
  assert.deepEqual(losses, [['queue-full', 1]]);
});

test('reports a permanently rejected batch without retry or response content', async () => {
  let requests = 0;
  const losses: [SemanticTransportLoss, number][] = [];
  const transport = createNativeSemanticTransport({
    endpoint,
    token,
    onLoss: (reason, count) => losses.push([reason, count]),
    async fetch() {
      requests++;
      return new Response(token, { status: 403 });
    },
  });
  transport.accept(event(1));
  assert.deepEqual(await transport.flush(), {
    delivered: 0,
    dropped: 1,
    remaining: 0,
  });
  assert.equal(requests, 1);
  assert.deepEqual(losses, [['rejected-batch', 1]]);
});

test('exhausts retries for backpressure and mismatched acknowledgements', async () => {
  let requests = 0;
  const losses: [SemanticTransportLoss, number][] = [];
  const transport = createNativeSemanticTransport({
    endpoint,
    token,
    retryDelayMs: 0,
    onLoss: (reason, count) => losses.push([reason, count]),
    async fetch() {
      requests++;
      if (requests === 1) return new Response(null, { status: 429 });
      return Response.json({
        version: 1,
        acknowledgements: [{ eventId: 'other-event', status: 'accepted' }],
      });
    },
  });
  assert.equal(transport.accept(event(1)), true);
  assert.deepEqual(await transport.flush(), {
    delivered: 0,
    dropped: 1,
    remaining: 0,
  });
  assert.equal(requests, 3);
  assert.deepEqual(losses, [['retry-exhausted', 1]]);
});

test('retains the exact batch and retry budget across Retry-After delays', async (t) => {
  let now = Date.parse('2026-12-08T13:00:00Z');
  t.mock.method(Date, 'now', () => now);
  const bodies: string[] = [];
  const losses: [SemanticTransportLoss, number][] = [];
  const transport = createNativeSemanticTransport({
    endpoint,
    token,
    onLoss: (reason, count) => losses.push([reason, count]),
    async fetch(_url, request) {
      const body = String(request?.body);
      bodies.push(body);
      if (bodies.length === 4) return acknowledgement(body, 'accepted');
      return new Response(null, {
        status: 429,
        headers: {
          'retry-after':
            bodies.length === 2 ? new Date(now + 60_000).toUTCString() : '60',
        },
      });
    },
  });
  assert.equal(transport.accept(event(1)), true);
  assert.deepEqual(await transport.flush(), {
    delivered: 0,
    dropped: 0,
    remaining: 1,
  });
  assert.equal(transport.accept(event(2)), true);
  const waiting = { delivered: 0, dropped: 0, remaining: 2 };
  assert.deepEqual(await transport.flush(), waiting);
  assert.equal(bodies.length, 1);
  now += 60_000;
  assert.deepEqual(await transport.flush(), waiting);
  assert.equal(bodies.length, 2);
  assert.deepEqual(await transport.flush(), waiting);
  assert.deepEqual(losses, []);
  now += 60_000;
  assert.deepEqual(await transport.flush(), {
    delivered: 0,
    dropped: 1,
    remaining: 1,
  });
  assert.deepEqual(bodies, [bodies[0], bodies[0], bodies[0]]);
  assert.deepEqual(losses, [['retry-exhausted', 1]]);
  assert.deepEqual(await transport.flush(), {
    delivered: 0,
    dropped: 0,
    remaining: 1,
  });
  assert.equal(bodies.length, 3);
  now += 60_000;
  assert.deepEqual(await transport.flush(), {
    delivered: 1,
    dropped: 0,
    remaining: 0,
  });
  assert.deepEqual(JSON.parse(bodies[3]!).events, [event(2)]);
});

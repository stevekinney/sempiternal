import assert from 'node:assert/strict';
import { test } from 'node:test';
import { semanticModelCallKey } from '@lostgradient/backchannel/semantic-events';
import { readSemanticEvent } from '@lostgradient/backchannel/semantic-events-v2';
import {
  createNativeSemanticProducer,
  createNativeSemanticTransport,
  type SemanticEvent,
  type SemanticEventV2,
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

function revisionTwoEvent(sequence: number): SemanticEventV2 {
  return { ...event(sequence), version: 2 } as SemanticEventV2;
}

/** A receiver that uses the released reader of both revisions. */
function collector(body: string, revisions: readonly number[]) {
  const { version, events } = JSON.parse(body) as {
    version: number;
    events: unknown[];
  };
  assert.equal(version, 1);
  const read = events.map((input) => readSemanticEvent(input));
  if (!read.every((result) => result.ok && revisions.includes(result.revision)))
    return new Response(null, { status: 422 });
  return acknowledgement(body, 'accepted');
}

function revisions(body: string) {
  return (JSON.parse(body) as { events: SemanticEvent[] }).events.map(
    (item) => item.version,
  );
}

test('keeps one event revision in each batch and preserves queue order', async () => {
  const bodies: string[] = [];
  const losses: SemanticTransportLoss[] = [];
  const transport = createNativeSemanticTransport({
    endpoint,
    token,
    onLoss: (reason) => losses.push(reason),
    async fetch(_url, request) {
      const body = String(request?.body);
      bodies.push(body);
      return collector(body, [1, 2]);
    },
  });
  for (const item of [
    revisionTwoEvent(1),
    revisionTwoEvent(2),
    event(3),
    revisionTwoEvent(4),
  ])
    assert.equal(transport.accept(item), true);
  while ((await transport.flush()).remaining > 0);
  assert.deepEqual(bodies.map(revisions), [[2, 2], [1], [2]]);
  assert.deepEqual(losses, []);
});

test('retries the exact revision 2 batch after a response is lost', async () => {
  const bodies: string[] = [];
  const losses: SemanticTransportLoss[] = [];
  const transport = createNativeSemanticTransport({
    endpoint,
    token,
    retryDelayMs: 0,
    onLoss: (reason) => losses.push(reason),
    async fetch(_url, request) {
      const body = String(request?.body);
      bodies.push(body);
      if (bodies.length === 1) throw new TypeError('response lost');
      return collector(body, [1, 2]);
    },
  });
  assert.equal(transport.accept(revisionTwoEvent(1)), true);
  assert.equal((await transport.flush()).delivered, 1);
  assert.equal(bodies.length, 2);
  assert.equal(bodies[0], bodies[1]);
  assert.deepEqual(losses, []);
});

test('drops and counts a revision 2 batch a version 1 receiver refuses', async () => {
  const losses: [SemanticTransportLoss, number][] = [];
  const bodies: string[] = [];
  const transport = createNativeSemanticTransport({
    endpoint,
    token,
    onLoss: (reason, count) => losses.push([reason, count]),
    async fetch(_url, request) {
      const body = String(request?.body);
      bodies.push(body);
      return collector(body, [1]);
    },
  });
  assert.equal(transport.accept(revisionTwoEvent(1)), true);
  assert.equal(transport.accept(revisionTwoEvent(2)), true);
  assert.equal(transport.accept(event(3)), true);
  assert.deepEqual(await transport.flush(), {
    delivered: 0,
    dropped: 2,
    remaining: 1,
  });
  assert.deepEqual(await transport.flush(), {
    delivered: 1,
    dropped: 0,
    remaining: 0,
  });
  assert.equal(bodies.length, 2);
  assert.deepEqual(losses, [['rejected-batch', 2]]);
});

test('bounds and counts invalid and oversize revision 2 events', () => {
  const losses: [SemanticTransportLoss, number][] = [];
  const transport = createNativeSemanticTransport({
    endpoint,
    token,
    onLoss: (reason, count) => losses.push([reason, count]),
  });
  const extra = { ...revisionTwoEvent(1), note: 'fixture-sensitive' };
  assert.equal(transport.accept(extra), false);
  const unknown = { ...revisionTwoEvent(1), version: 3 };
  assert.equal(transport.accept(unknown as unknown as SemanticEventV2), false);
  const oversize = revisionTwoEvent(1);
  const reference = oversize.identity.execution!.reference;
  for (const field of ['connectionId', 'workflowId'] as const)
    reference[field] = '\u0001'.repeat(2048);
  assert.equal(transport.accept(oversize), false);
  for (let index = 1; index <= 128; index++)
    assert.equal(transport.accept(revisionTwoEvent(index)), true);
  assert.equal(transport.accept(revisionTwoEvent(129)), false);
  assert.deepEqual(losses, [
    ['invalid-event', 1],
    ['invalid-event', 1],
    ['event-too-large', 1],
    ['queue-full', 1],
  ]);
});

test('reports each observation a full queue refuses from its producer', async () => {
  const losses: [SemanticTransportLoss, number][] = [];
  const transport = createNativeSemanticTransport({
    endpoint,
    token,
    onLoss: (reason, count) => losses.push([reason, count]),
    async fetch(_url, request) {
      return acknowledgement(String(request?.body), 'accepted');
    },
  });
  const producer = createNativeSemanticProducer({
    capture: 'metadata',
    accept: transport.accept,
  });
  const { identity, observationId, kind, observation } = event(1);
  assert.equal(kind, 'tool');
  const results = Array.from({ length: 130 }, () =>
    producer.observe({
      kind: 'tool',
      identity: { ...identity, execution: identity.execution! },
      observationId,
      observation: observation as { name: string; outcome: 'succeeded' },
    }),
  );
  assert.deepEqual(results.slice(127), ['captured', 'dropped', 'dropped']);
  assert.deepEqual(losses, [
    ['queue-full', 1],
    ['queue-full', 1],
  ]);
  assert.deepEqual(await transport.flush(), {
    delivered: 64,
    dropped: 0,
    remaining: 64,
  });
});

test('can report retry exhaustion for events the receiver holds', async () => {
  const held = new Set<string>();
  const losses: [SemanticTransportLoss, number][] = [];
  const transport = createNativeSemanticTransport({
    endpoint,
    token,
    retryDelayMs: 0,
    onLoss: (reason, count) => losses.push([reason, count]),
    async fetch(_url, request) {
      const { events } = JSON.parse(String(request?.body)) as {
        events: SemanticEvent[];
      };
      for (const { eventId } of events) held.add(eventId);
      throw new TypeError('connection closed after commit');
    },
  });
  transport.accept(event(1));
  assert.deepEqual(await transport.flush(), {
    delivered: 0,
    dropped: 1,
    remaining: 0,
  });
  assert.deepEqual(losses, [['retry-exhausted', 1]]);
  assert.equal(held.size, 1);
});

// Each producer has its own stream, and the stream is part of the call's key.
test('a replacement process resends a saved model event as the same call', async (context) => {
  for (const revision of [1, 2] as const)
    await context.test(`revision ${revision}`, async () => {
      const observe = () => {
        const events: (SemanticEvent | SemanticEventV2)[] = [];
        const result = createNativeSemanticProducer({
          capture: 'metadata',
          receiverVersions: [revision],
          onDowngrade: () => {},
          onLoss: () => assert.fail('no telemetry loss expected'),
          accept(accepted) {
            events.push(accepted);
            return true;
          },
        }).observe({
          kind: 'model',
          identity: { execution: event(1).identity.execution! },
          observationId: 'dispatch-1',
          observation: {
            provider: 'fixture-provider',
            model: 'fixture-model',
            outcome: 'succeeded',
            billing: 'api-key',
            purpose: 'model-inference',
            senderClaim: { runtime: 'local' },
            usage: {
              cachedInputTokens: { source: 'unknown' },
              reasoningTokens: { source: 'unknown' },
              inputTokens: { source: 'provider-reported', tokens: 12 },
              outputTokens: { source: 'provider-reported', tokens: 3 },
            },
          },
        });
        assert.equal(result, 'captured');
        assert.equal(events.length, 1);
        assert.equal(events[0]!.version, revision);
        return events[0]!;
      };
      const original = observe();
      const saved = JSON.stringify(original);

      const sent: string[] = [];
      const replacement = createNativeSemanticTransport({
        endpoint,
        token,
        onLoss: () => assert.fail('no telemetry loss expected'),
        async fetch(_url, request) {
          sent.push(String(request?.body));
          return acknowledgement(sent.at(-1)!, 'duplicate');
        },
      });
      assert.equal(replacement.accept(JSON.parse(saved)), true);
      assert.deepEqual(await replacement.flush(), {
        delivered: 1,
        dropped: 0,
        remaining: 0,
      });
      assert.equal(sent.length, 1);
      const [resent] = JSON.parse(sent[0]!).events;
      assert.deepEqual(resent, JSON.parse(saved));

      const key = (from: SemanticEvent | SemanticEventV2) =>
        semanticModelCallKey('fixture-environment', {
          streamId: from.streamId,
          observationId: from.observationId,
        });
      assert.equal(key(resent), key(original));
      assert.notEqual(key(observe()), key(original));
    });
});

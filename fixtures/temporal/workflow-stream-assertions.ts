import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { Client } from '@temporalio/client';
import { defaultPayloadConverter } from '@temporalio/common';
import type { PayloadCodec } from '@temporalio/common';
import proto from '@temporalio/proto';
import type { TestWorkflowEnvironment } from '@temporalio/testing';
import { Worker } from '@temporalio/worker';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import {
  encodePayloadWire,
  workflowStreamPublishSignal,
} from '@temporalio/workflow-streams/workflow';
import {
  createWorkflowStreamSubscription,
  payloadSchema,
  workflowStreamOperations,
} from 'temporal-integration';
import type {
  WorkflowExecution,
  WorkflowStreamCursor,
} from 'temporal-integration';
import { interpretPayload } from 'temporal-integration/codecs';
import { createHttpTransport } from 'temporal-integration/http';
import {
  createHttpHandler,
  createOperationExecutor,
  createServerPayloadDecoder,
  createWorkflowStreamOperations,
  normalizeMessage,
} from 'temporal-integration/server';
import { operationErrorMatches, until } from './environment.ts';
import { encryptedEncoding, fixtureCodec } from './fixture-envelope-codec.ts';
import type { workflowStreamFixture } from './workflow-stream-fixture.ts';

const { Payload } = proto.temporal.api.common.v1;

/** Verify the actual optional SDK protocol through the host's typed HTTP operations. */
export async function verifyWorkflowStreams(
  environment: TestWorkflowEnvironment,
  workflowBundle: WorkflowBundleWithSourceMap,
  namespace: string,
  prefix: string,
) {
  const taskQueue = `${prefix}-stream-worker`;
  const codec = fixtureCodec(randomBytes(32));
  const dataConverter = { payloadCodecs: [codec] };
  const client = new Client({
    connection: environment.connection,
    namespace,
    dataConverter,
  });
  const worker = await Worker.create({
    connection: environment.nativeConnection,
    namespace,
    taskQueue,
    workflowBundle,
    dataConverter,
  });
  return worker.runUntil(() =>
    verifyProtocol(client, namespace, taskQueue, prefix, codec),
  );
}

async function verifyProtocol(
  client: Client,
  namespace: string,
  taskQueue: string,
  prefix: string,
  codec: PayloadCodec,
) {
  const workflowId = `${prefix}-stream`;
  const handle = await client.workflow.start<typeof workflowStreamFixture>(
    'workflowStreamFixture',
    {
      workflowId,
      taskQueue,
      workflowExecutionTimeout: '120s',
    },
  );
  const execution: WorkflowExecution = {
    kind: 'workflow-execution',
    connectionId: 'fixture',
    namespace,
    workflowId,
    runId: handle.firstExecutionRunId,
  };
  const original = client.workflow.getHandle(workflowId, execution.runId, {
    followRuns: false,
  });
  const registeredRuns = new Set<string>();
  let registrationChecks = 0;
  let polls = 0;
  const streamOperations = createWorkflowStreamOperations({
    registeredClient(target) {
      registrationChecks++;
      if (target.workflowId === workflowId && registeredRuns.has(target.runId))
        return client;
    },
  });
  const executor = createOperationExecutor(streamOperations, {
    audit: ({ operationId, phase }) => {
      if (
        operationId === workflowStreamOperations.poll.descriptor.id &&
        phase === 'start'
      )
        polls++;
    },
  });
  const appTransport = (allowed = true) => {
    const origin = 'http://localhost';
    const scope = {
      authorizationKey: randomUUID(),
      connectionId: execution.connectionId,
    };
    const handler = createHttpHandler({
      origin,
      executor,
      authenticate: () => ({
        principal: 'fixture-stream',
        scope,
        authorize: () => (allowed ? 'allowed' : 'forbidden'),
      }),
    });
    return createHttpTransport({
      endpoint: `${origin}/temporal`,
      context: scope,
      fetch: (request, init) => handler(new Request(request, init)),
    });
  };
  const transport = appTransport();
  const offset = () =>
    transport.execute(workflowStreamOperations.offset, { execution });
  await assert.rejects(
    offset(),
    operationErrorMatches('UNSUPPORTED', 'not-dispatched'),
  );
  registeredRuns.add(execution.runId);
  const checks = registrationChecks;
  await assert.rejects(
    appTransport(false).execute(workflowStreamOperations.offset, { execution }),
    operationErrorMatches('FORBIDDEN', 'not-dispatched'),
  );
  assert.equal(registrationChecks, checks);

  const publish = (sequence: number, topic: string, input: string) =>
    original.signal(workflowStreamPublishSignal, {
      publisher_id: 'fixture-publisher',
      sequence,
      items: [
        {
          topic,
          data: encodePayloadWire(defaultPayloadConverter.toPayload(input)),
        },
      ],
    });
  await publish(1, 'alpha', 'first');
  await publish(1, 'alpha', 'duplicate');
  await publish(2, 'beta', 'other topic');
  await publish(3, 'alpha', 'x'.repeat(450_000));
  await publish(4, 'alpha', 'y'.repeat(450_000));
  await publish(5, 'alpha', 'tail');
  await until(
    'stream publisher deduplicated',
    offset,
    (result) => result.offset === 5,
  );

  const observation = new AbortController();
  const subscription = createWorkflowStreamSubscription(transport, execution, [
    'alpha',
  ]);
  const start = subscription.start();
  const deniedScope = createWorkflowStreamSubscription(
    appTransport(),
    execution,
    ['alpha'],
  );
  await assert.rejects(
    deniedScope.observe(start, observation)[Symbol.asyncIterator]().next(),
    operationErrorMatches('FORBIDDEN'),
  );
  const wrongTopic = createWorkflowStreamSubscription(transport, execution, [
    'beta',
  ]);
  await assert.rejects(
    wrongTopic.observe(start, observation)[Symbol.asyncIterator]().next(),
    operationErrorMatches('INVALID_INPUT'),
  );

  const firstIterator = subscription
    .observe(start, observation)
    [Symbol.asyncIterator]();
  const beforeFirst = polls;
  const first = (await firstIterator.next()).value;
  assert.equal(first?.state, 'items');
  if (first?.state !== 'items')
    throw new Error('Expected a Workflow stream batch');
  assert.deepEqual(
    first.items.map(({ offset }) => offset),
    [0, 2],
  );
  assert.equal(first.moreReady, true);
  assert.deepEqual(interpretPayload(first.items[0]!.payload), {
    state: 'interpreted',
    encoding: 'json/plain',
    value: 'first',
  });
  await offset();
  assert.equal(
    polls,
    beforeFirst + 1,
    'Pausing the consumer must not prefetch another batch',
  );
  await firstIterator.return?.();

  async function readOne(cursor: WorkflowStreamCursor) {
    const iterator = subscription
      .observe(cursor, observation)
      [Symbol.asyncIterator]();
    try {
      return (await iterator.next()).value;
    } finally {
      await iterator.return?.();
    }
  }
  const repeated = await readOne(start);
  assert.ok(repeated?.state === 'items');
  assert.deepEqual(repeated.items, first.items);
  const resumed = await readOne(first.cursor);
  assert.equal(resumed?.state, 'items');
  if (resumed?.state !== 'items')
    throw new Error('Expected a resumed Workflow stream batch');
  assert.deepEqual(
    resumed.items.map(({ offset }) => offset),
    [3, 4],
  );
  assert.equal(resumed.cursor.offset, 5);
  assert.equal(resumed.moreReady, false);

  const acceptedPolls = async () => {
    const history = await client.workflowService.getWorkflowExecutionHistory({
      namespace,
      execution,
    });
    return (
      history.history?.events?.filter((event) =>
        event.workflowExecutionUpdateAcceptedEventAttributes?.acceptedRequest?.meta?.updateId?.startsWith(
          'toolkit-stream-',
        ),
      ).length ?? 0
    );
  };
  assert.equal(
    await acceptedPolls(),
    2,
    'Replaying one poll ID must not register another Update',
  );

  const disconnect = new AbortController();
  const idle = subscription
    .observe(resumed.cursor, disconnect)
    [Symbol.asyncIterator]();
  const cancellation = assert.rejects(
    idle.next(),
    operationErrorMatches('CANCELED'),
  );
  await until(
    'idle Workflow stream poll accepted',
    acceptedPolls,
    (count) => count === 3,
  );
  disconnect.abort();
  await cancellation;
  await publish(6, 'alpha', 'after disconnect');
  const afterDisconnect = await readOne(resumed.cursor);
  assert.equal(afterDisconnect?.state, 'items');
  if (afterDisconnect?.state !== 'items')
    throw new Error('Expected a reconnected Workflow stream batch');
  assert.deepEqual(
    afterDisconnect.items.map(({ offset }) => offset),
    [5],
  );
  assert.equal(afterDisconnect.cursor.offset, 6);
  assert.equal(
    await acceptedPolls(),
    3,
    'Resuming an interrupted poll must reuse the accepted Update',
  );

  await original.signal('fixtureTruncateStream', 3);
  await until(
    'stream truncation applied',
    () => original.query<{ watermark: number }>('fixtureStreamState'),
    ({ watermark }) => watermark === 3,
  );
  const truncated = await readOne({ ...subscription.start(), offset: 1 });
  assert.equal(truncated?.state, 'truncated');
  assert.equal(truncated?.cursor.offset, 1);
  const restarted = await readOne(subscription.start());
  assert.equal(restarted?.state, 'items');
  if (restarted?.state !== 'items')
    throw new Error('Expected retained Workflow stream items');
  assert.deepEqual(
    restarted.items.map(({ offset }) => offset),
    [3, 4, 5],
  );
  const unfiltered = createWorkflowStreamSubscription(transport, execution)
    .observe(undefined, observation)
    [Symbol.asyncIterator]();
  const retained = (await unfiltered.next()).value;
  assert.ok(retained?.state === 'items');
  assert.equal(retained.retainedFrom, 3);
  assert.deepEqual(
    retained.items.map(({ offset }) => offset),
    [3, 4, 5],
  );
  await unfiltered.return?.();

  await original.signal('fixtureDrainStream');
  await until(
    'stream drained',
    () => original.query<{ draining: boolean }>('fixtureStreamState'),
    ({ draining }) => draining,
  );
  const drain = await readOne(afterDisconnect.cursor);
  assert.equal(drain?.state, 'draining');
  await original.signal('fixtureRollStream');
  await until(
    'stream run continued as new',
    async () => (await original.describe()).status.name,
    (status) => status === 'CONTINUED_AS_NEW',
  );
  const closed = await readOne(afterDisconnect.cursor);
  assert.equal(closed?.state, 'closed');
  if (closed?.state !== 'closed' || !closed.nextExecution)
    throw new Error('Expected exact successor Run ID');
  const successor = closed.nextExecution;
  assert.notEqual(successor.runId, execution.runId);
  await assert.rejects(
    transport.execute(workflowStreamOperations.offset, {
      execution: successor,
    }),
    operationErrorMatches('UNSUPPORTED'),
  );
  registeredRuns.add(successor.runId);
  const next = createWorkflowStreamSubscription(transport, successor, [
    'alpha',
  ]);
  await assert.rejects(
    next
      .observe(afterDisconnect.cursor, observation)
      [Symbol.asyncIterator]()
      .next(),
    operationErrorMatches('INVALID_INPUT'),
  );
  const nextIterator = next
    .observe(
      { ...next.start(), offset: afterDisconnect.cursor.offset },
      observation,
    )
    [Symbol.asyncIterator]();
  const nextBatch = (await nextIterator.next()).value;
  assert.equal(nextBatch?.state, 'items');
  if (nextBatch?.state !== 'items')
    throw new Error('Expected a successor Workflow stream batch');
  assert.deepEqual(
    nextBatch.items.map(({ offset }) => offset),
    [6],
  );
  assert.deepEqual(interpretPayload(nextBatch.items[0]!.payload), {
    state: 'interpreted',
    encoding: 'json/plain',
    value: 'successor',
  });
  const successorHandle = client.workflow.getHandle(
    workflowId,
    successor.runId,
    { followRuns: false },
  );
  await successorHandle.signal('fixtureCloseStream');
  await successorHandle.result();
  const terminal = (await nextIterator.next()).value;
  assert.ok(terminal?.state === 'closed');
  assert.equal(terminal.nextExecution, undefined);
  assert.equal((await nextIterator.next()).done, true);

  const history = await client.workflowService.getWorkflowExecutionHistory({
    namespace,
    execution,
  });
  const signals =
    history.history?.events?.flatMap(
      (event) =>
        event.workflowExecutionSignaledEventAttributes?.input?.payloads ?? [],
    ) ?? [];
  const encrypted = signals.find(
    ({ metadata }) =>
      Buffer.from(metadata?.encoding ?? []).toString() === encryptedEncoding,
  );
  const plain = signals.find(
    ({ metadata }) =>
      Buffer.from(metadata?.encoding ?? []).toString() === 'json/plain',
  );
  assert.ok(encrypted?.data && encrypted.data.length < 32_768 && plain);
  const wire = (payload: typeof plain) =>
    payloadSchema.parse(normalizeMessage(Payload, Payload.create(payload)));
  const observed = wire(encrypted);
  assert.deepEqual(interpretPayload(observed), {
    state: 'unknown',
    encoding: encryptedEncoding,
  });
  const provenance = {
    mode: 'server-converter' as const,
    configurationId: 'fixture-stream-codec',
    context: { ...transport.context, namespace },
  };
  const missingKey = createServerPayloadDecoder(provenance, {
    payloadCodecs: [fixtureCodec()],
  });
  const [unavailable, unaffected] = await Promise.allSettled([
    missingKey.decode([observed]),
    missingKey.decode([wire(plain)]),
  ]);
  assert.ok(
    unavailable.status === 'rejected' &&
      unavailable.reason instanceof Error &&
      unavailable.reason.message === 'Fixture codec key is unavailable',
  );
  assert.deepEqual(unaffected, { status: 'fulfilled', value: [wire(plain)] });
  const configured = createServerPayloadDecoder(provenance, {
    payloadCodecs: [codec],
  });
  const [decoded] = await configured.decode([observed]);
  assert.ok(decoded && decoded.data !== observed.data);
  assert.equal(interpretPayload(decoded).state, 'interpreted');

  return {
    execution,
    successor,
    publishedOffsets: [0, 2, 3, 4, 5, 6],
    truncatedOffset: truncated?.cursor.offset,
    publisherDeduplicated: true,
    interruptedPollReused: true,
    prefetched: false,
    encryptedEnvelopeVerified: true,
    missingKeyIsolated: true,
  };
}

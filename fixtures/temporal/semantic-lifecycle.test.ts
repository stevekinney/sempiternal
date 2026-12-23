import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { activityInfo } from '@temporalio/activity';
import { readSemanticEvent } from '@lostgradient/backchannel/semantic-events-v2';
import { Client, Connection } from '@temporalio/client';
import { NativeConnection, Worker } from '@temporalio/worker';
import {
  createNativeSemanticProducer,
  createNativeSemanticTransport,
  nativeSemanticActivityIdentity,
  nativeSemanticModelDispatchIdentity,
  type SemanticEvent,
  type SemanticEventV2,
  type SemanticProducerLoss,
  type SemanticTransportLoss,
} from 'sempiternal-web/server';
import { startTemporalServer } from './environment.ts';
import type {
  semanticLifecycle,
  semanticRevisionTwo,
} from './semantic-lifecycle-workflow.ts';

const workflowsPath = fileURLToPath(
  new URL('./semantic-lifecycle-workflow.ts', import.meta.url),
);

async function waitUntilReady(query: () => Promise<boolean>) {
  const signal = AbortSignal.timeout(60_000);
  while (!(await query())) await delay(50, undefined, { signal });
}

test(
  'preserves native attempts, continuation, and telemetry loss across Workers and replay',
  { timeout: 240_000 },
  async () => {
    const taskQueue = 'semantic-lifecycle';
    const accepted = new Map<string, SemanticEvent>();
    const reportedLoss: [SemanticTransportLoss, number][] = [];
    let dropResponse = true;
    let collectorUnavailable = false;
    function createWorkerTransport() {
      return createNativeSemanticTransport({
        endpoint: 'https://fixture.invalid/semantic',
        token: 'fixture-token',
        retryDelayMs: 0,
        onLoss: (reason, count) => reportedLoss.push([reason, count]),
        async fetch(_url, request) {
          if (collectorUnavailable) return new Response(null, { status: 503 });
          const { events } = JSON.parse(String(request?.body)) as {
            events: SemanticEvent[];
          };
          const acknowledgements = events.map((event) => {
            const previous = accepted.get(event.eventId);
            if (previous) assert.deepEqual(event, previous);
            accepted.set(event.eventId, event);
            return {
              eventId: event.eventId,
              status: previous ? 'duplicate' : 'accepted',
            };
          });
          if (dropResponse) {
            dropResponse = false;
            throw new Error('response lost after acceptance');
          }
          return Response.json({ version: 1, acknowledgements });
        },
      });
    }

    await using server = await startTemporalServer(['default']);
    const connection = await Connection.connect({ address: server.address });
    const native = await NativeConnection.connect({ address: server.address });
    try {
      const client = new Client({ connection });
      async function createWorker() {
        const transport = createWorkerTransport();
        const producer = createNativeSemanticProducer({
          capture: 'metadata',
          accept: transport.accept,
        });
        const worker = await Worker.create({
          connection: native,
          workflowsPath,
          taskQueue,
          activities: {
            async record(label: string) {
              const context = activityInfo();
              const identity = nativeSemanticActivityIdentity(
                'fixture',
                context,
              );
              assert.ok(identity?.attempt);
              const retry = label === 'retry' && context.attempt === 1;
              producer.observe({
                kind: 'tool',
                identity,
                observationId: identity.attempt.id,
                observation: {
                  name: label,
                  outcome: retry ? 'failed' : 'succeeded',
                },
              });
              if (retry) throw new Error('fixture retry');
            },
          },
        });
        return { worker, transport };
      }

      const first = await createWorker();
      const initial = await first.worker.runUntil(async () => {
        const handle = await client.workflow.start<typeof semanticLifecycle>(
          'semanticLifecycle',
          { workflowId: 'lifecycle', taskQueue, args: ['first'] },
        );
        await waitUntilReady(() => handle.query<boolean>('semantic-ready'));
        assert.deepEqual(await first.transport.flush(), {
          delivered: 26,
          dropped: 0,
          remaining: 0,
        });
        return handle;
      });
      const initialRunId = initial.firstExecutionRunId;
      const firstEvents = [...accepted.values()];
      assert.equal(firstEvents.length, 26);
      assert.ok(
        firstEvents.every(
          (event) => event.identity.execution?.reference.runId === initialRunId,
        ),
      );
      const attempts = firstEvents.filter(
        (event) => event.kind === 'tool' && event.observation.name === 'retry',
      );
      assert.equal(attempts.length, 2);
      assert.equal(
        attempts[0]?.identity.operation?.id,
        attempts[1]?.identity.operation?.id,
      );
      assert.notEqual(
        attempts[0]?.identity.attempt?.id,
        attempts[1]?.identity.attempt?.id,
      );
      assert.equal(
        new Set(
          firstEvents.slice(2).map((event) => event.identity.operation?.id),
        ).size,
        24,
      );

      const replacement = await createWorker();
      await replacement.worker.runUntil(async () => {
        await initial.signal('semantic-advance');
        assert.equal(await initial.result(), 'finished');
        const successor = await client.workflow
          .getHandle(initial.workflowId)
          .describe();
        assert.notEqual(successor.runId, initialRunId);
        assert.deepEqual(await replacement.transport.flush(), {
          delivered: 1,
          dropped: 0,
          remaining: 0,
        });
        const successorEvent = [...accepted.values()].at(-1);
        assert.equal(
          successorEvent?.identity.execution?.reference.runId,
          successor.runId,
        );
        assert.notEqual(successorEvent?.streamId, firstEvents[0]?.streamId);

        const canceled = await client.workflow.start<typeof semanticLifecycle>(
          'semanticLifecycle',
          { workflowId: 'canceled-lifecycle', taskQueue, args: ['cancel'] },
        );
        await waitUntilReady(() => canceled.query<boolean>('semantic-ready'));
        await canceled.cancel();
        await assert.rejects(canceled.result(), {
          name: 'WorkflowFailedError',
        });
        const canceledRun = await canceled.describe();
        assert.match(canceledRun.status.name, /^CANCEL(L)?ED$/);
        collectorUnavailable = true;
        assert.deepEqual(await replacement.transport.flush(), {
          delivered: 0,
          dropped: 1,
          remaining: 0,
        });
        assert.deepEqual(reportedLoss, [['retry-exhausted', 1]]);
        assert.ok(
          [...accepted.values()].every(
            (event) =>
              event.identity.execution?.reference.runId !== canceledRun.runId,
          ),
        );
      });

      const history = await client.workflow
        .getHandle(initial.workflowId, initialRunId)
        .fetchHistory();
      assert.ok((history.events?.length ?? 0) > 128);
      await Worker.runReplayHistory(
        { workflowsPath },
        history,
        initial.workflowId,
      );
      assert.equal(accepted.size, 27);
      assert.deepEqual(await replacement.transport.flush(), {
        delivered: 0,
        dropped: 0,
        remaining: 0,
      });
    } finally {
      await native.close();
      await connection.close();
    }
  },
);

test(
  'reports revision 2 observations without changing the Activity result',
  { timeout: 240_000 },
  async () => {
    const taskQueue = 'semantic-revision-two';
    const reportedLoss: [SemanticTransportLoss, number][] = [];
    const omitted: (readonly string[])[] = [];
    const unsupported: string[] = [];
    const stored: unknown[] = [];
    let readable: number[] = [1];
    let sinkFails = false;
    const transport = createNativeSemanticTransport({
      endpoint: 'https://fixture.invalid/semantic',
      token: 'fixture-token',
      onLoss: (reason, count) => reportedLoss.push([reason, count]),
      // A collector that reads with the released reader and refuses other revisions.
      async fetch(_url, request) {
        const { events } = JSON.parse(String(request?.body)) as {
          events: { eventId: string }[];
        };
        const read = events.map((event) => readSemanticEvent(event));
        if (
          !read.every(
            (result) => result.ok && readable.includes(result.revision),
          )
        ) {
          return new Response(null, { status: 422 });
        }
        stored.push(...events);
        return Response.json({
          version: 1,
          acknowledgements: events.map(({ eventId }) => ({
            eventId,
            status: 'accepted',
          })),
        });
      },
    });
    const options = {
      capture: 'metadata' as const,
      receiverVersions: [2] as number[],
      accept(event: SemanticEvent | SemanticEventV2) {
        if (sinkFails) throw new Error('sink unavailable');
        return transport.accept(event);
      },
      onDowngrade: (fields: readonly string[]) => omitted.push(fields),
      onLoss: (reason: SemanticProducerLoss) => unsupported.push(reason),
    };
    const producer = createNativeSemanticProducer(options);
    const captures: string[] = [];

    await using server = await startTemporalServer(['default']);
    const connection = await Connection.connect({ address: server.address });
    const native = await NativeConnection.connect({ address: server.address });
    try {
      const client = new Client({ connection });
      const worker = await Worker.create({
        connection: native,
        workflowsPath,
        taskQueue,
        activities: {
          async invoke() {
            const dispatch = nativeSemanticModelDispatchIdentity(
              'fixture',
              activityInfo(),
              { callKey: 'summarize', dispatchKey: 'request' },
            );
            assert.ok(dispatch);
            captures.push(
              producer.observe({
                kind: 'model',
                identity: dispatch.identity,
                observationId: dispatch.dispatchId,
                observation: {
                  provider: 'fixture',
                  model: 'fixture-model',
                  outcome: 'succeeded',
                  billing: 'plan',
                  purpose: 'model-inference',
                  connection: { scope: 'fixture', id: 'account-1' },
                  senderClaim: { runtime: 'local' },
                  usage: {
                    inputTokens: { source: 'provider-reported', tokens: 2 },
                    outputTokens: { source: 'estimated', tokens: 3 },
                    cachedInputTokens: { source: 'unknown' },
                    reasoningTokens: { source: 'unknown' },
                  },
                },
              }),
            );
            await transport.flush();
            return 'model-result';
          },
        },
      });
      await worker.runUntil(async () => {
        const run = async (workflowId: string) => {
          const handle = await client.workflow.start<
            typeof semanticRevisionTwo
          >('semanticRevisionTwo', { workflowId, taskQueue });
          assert.equal(await handle.result(), 'model-result');
          return handle;
        };
        await run('refused');
        assert.deepEqual(reportedLoss, [['rejected-batch', 1]]);
        options.receiverVersions = [1];
        await run('downgraded');
        options.receiverVersions = [2];
        readable = [1, 2];
        sinkFails = true;
        await run('sink-failure');
        sinkFails = false;
        const accepted = await run('accepted');

        assert.deepEqual(captures, [
          'captured',
          'captured',
          'dropped',
          'captured',
        ]);
        assert.equal(omitted.length, 1);
        assert.deepEqual(unsupported, []);
        const read = stored.map((event) => readSemanticEvent(event));
        assert.deepEqual(
          read.map((result) => result.ok && result.revision),
          [1, 2],
        );
        const last = read[1];
        assert.ok(last?.ok);
        assert.equal(
          last.event.identity.execution?.reference.runId,
          accepted.firstExecutionRunId,
        );
      });
    } finally {
      await native.close();
      await connection.close();
    }
  },
);

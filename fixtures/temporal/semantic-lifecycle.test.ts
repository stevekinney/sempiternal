import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { activityInfo } from '@temporalio/activity';
import {
  readSemanticEvent,
  semanticAuthoritativeTokenUsage,
} from '@lostgradient/backchannel/semantic-events-v2';
import { Client, Connection } from '@temporalio/client';
import {
  DefaultLogger,
  type LogEntry,
  NativeConnection,
  Runtime,
  Worker,
} from '@temporalio/worker';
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
  semanticModelCall,
  semanticModelCalls,
  semanticModelOverlap,
  semanticModelReplacement,
  semanticRevisionTwo,
} from './semantic-lifecycle-workflow.ts';
import {
  collectorEndpoint,
  forwardTo,
  startCollector,
} from './semantic-model-collector.ts';
import {
  callModel,
  createModelReporter,
  type ModelReporter,
  type Receipt,
} from './semantic-model-dispatch.ts';
import { modelUsage, startModelProvider } from './semantic-model-provider.ts';

// Everything this process logs or prints is kept, so the model scenarios can search it.
const sdkLogs: LogEntry[] = [];
const processOutput = { stdout: [] as string[], stderr: [] as string[] };
for (const name of ['stdout', 'stderr'] as const) {
  const stream = process[name];
  const write = stream.write.bind(stream) as (...args: unknown[]) => boolean;
  stream.write = ((...args: unknown[]) => {
    const chunk = args[0] as string | Uint8Array;
    processOutput[name].push(
      typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString(),
    );
    return write(...args);
  }) as typeof stream.write;
}
Runtime.install({
  telemetryOptions: { logging: { forward: {} } },
  logger: new DefaultLogger('INFO', (entry) => {
    sdkLogs.push(entry);
    console.error(entry.level, entry.message, entry.meta ?? '');
  }),
});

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

function createSecrets() {
  return {
    prompt: `prompt-canary-${randomUUID()}`,
    output: `output-canary-${randomUUID()}`,
    apiKey: `provider-key-canary-${randomUUID()}`,
    token: `ingest-token-canary-${randomUUID()}`,
  };
}

/**
 * Neither content nor credentials may reach the receiver, the SDK log or the process output. An
 * empty surface would hold no secret, so each one must also show something it has to have captured,
 * and the provider must show that it sends the output, which callers read and discard.
 */
async function assertNoSecrets(
  secrets: ReturnType<typeof createSecrets>,
  provider: Awaited<ReturnType<typeof startModelProvider>>,
  requests: Awaited<ReturnType<typeof startCollector>>['requests'],
  taskQueue: string,
  childOutput: Record<string, string[]> = {},
) {
  const answer = await fetch(provider.url, {
    method: 'POST',
    headers: { authorization: `Bearer ${secrets.apiKey}` },
    body: JSON.stringify({ call: 'a', prompt: secrets.prompt }),
  });
  assert.ok(
    (await answer.text()).includes(secrets.output),
    'the provider sent no output canary',
  );
  const control = `capture control ${randomUUID()}`;
  console.log(control);
  const surfaces: Record<string, { text: string; captured: boolean }> = {
    'collector bodies': {
      text: requests.map(({ body }) => body).join('\n'),
      captured: requests.length > 0,
    },
    'collector headers': {
      text: inspect(
        requests.map(
          ({ headers: { authorization: _token, ...headers } }) => headers,
        ),
        { depth: null },
      ),
      captured: requests.length > 0,
    },
    'SDK logs': {
      text: inspect(sdkLogs, {
        depth: null,
        maxArrayLength: null,
        maxStringLength: null,
      }),
      captured: sdkLogs.some(
        ({ meta }) => meta?.taskQueue === taskQueue && meta.state === 'STOPPED',
      ),
    },
  };
  const stdout = processOutput.stdout.join('');
  surfaces['process stdout'] = {
    text: stdout,
    captured: stdout.includes(control),
  };
  // The SDK logger above prints to standard error, with the task queue of each Worker.
  const stderr = processOutput.stderr.join('');
  surfaces['process stderr'] = {
    text: stderr,
    captured: stderr.includes(taskQueue),
  };
  for (const [surface, chunks] of Object.entries(childOutput)) {
    const text = chunks.join('');
    surfaces[surface] = {
      text,
      captured: text.includes('semantic-model-process output'),
    };
  }
  assert.deepEqual(
    Object.keys(surfaces).filter((surface) => !surfaces[surface]?.captured),
    [],
    'the canary check captured nothing from these surfaces',
  );
  for (const [surface, { text }] of Object.entries(surfaces)) {
    for (const [name, secret] of Object.entries(secrets)) {
      assert.equal(text.includes(secret), false, `${surface} holds ${name}`);
    }
  }
  assert.ok(
    requests.every(
      ({ headers }) => headers.authorization === `Bearer ${secrets.token}`,
    ),
  );
}

/** A port that was free a moment ago and has no listener. */
async function refusedUrl() {
  const server = createServer().listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  server.close();
  await once(server, 'close');
  return `http://127.0.0.1:${address.port}/semantic`;
}

function createTransport(token: string, collectorUrl: string) {
  const losses: [SemanticTransportLoss, number][] = [];
  const transport = createNativeSemanticTransport({
    endpoint: collectorEndpoint,
    token,
    retryDelayMs: 0,
    onLoss: (reason, count) => losses.push([reason, count]),
    fetch: forwardTo(collectorUrl),
  });
  return { ...transport, losses };
}

async function withTemporal(
  run: (context: {
    client: Client;
    native: NativeConnection;
    address: string;
  }) => Promise<void>,
) {
  await using server = await startTemporalServer(['default']);
  const connection = await Connection.connect({ address: server.address });
  try {
    const native = await NativeConnection.connect({ address: server.address });
    try {
      await run({
        client: new Client({ connection }),
        native,
        address: server.address,
      });
    } finally {
      await native.close();
    }
  } finally {
    await connection.close();
  }
}

for (const schema of [1, 2] as const) {
  test(
    `attributes revision ${schema} model calls across retries, a cut stream, a lost acknowledgment and replay`,
    { timeout: 240_000 },
    async (context) => {
      const taskQueue = `semantic-model-revision-${schema}`;
      const secrets = createSecrets();
      await using provider = await startModelProvider({
        ...secrets,
        cutRequest: 2,
      });
      await using collector = await startCollector();
      collector.behavior.loseNextAcknowledgement = true;
      const transport = createTransport(secrets.token, collector.url);
      const report = createModelReporter(schema, transport.accept);
      // Stands in for the host's durable record of successful dispatches.
      const receipts = new Map<string, Receipt>();
      const attempts: number[] = [];

      await withTemporal(async ({ client, native }) => {
        const worker = await Worker.create({
          connection: native,
          workflowsPath,
          taskQueue,
          activities: {
            async modelCalls(prompt: string) {
              const { attempt } = activityInfo();
              attempts.push(attempt);
              if (attempt === 1) throw new Error('fixture failure before send');
              const request = {
                provider: { url: provider.url, apiKey: secrets.apiKey },
                report,
                prompt,
              };
              const recorded = receipts.get('a');
              if (recorded) {
                report(recorded.dispatch, 'succeeded', recorded.usage);
              } else {
                assert.equal(provider.requests.length, 0);
                receipts.set('a', await callModel({ ...request, call: 'a' }));
              }
              await callModel({
                ...request,
                call: 'b',
                // Close the socket only after the provisional usage was read.
                started: attempt === 2 ? () => provider.cut() : undefined,
              });
              return 'model-result';
            },
          },
        });
        const workflowId = `model-calls-${schema}`;
        const handle = await worker.runUntil(async () => {
          const started = await client.workflow.start<
            typeof semanticModelCalls
          >('semanticModelCalls', {
            workflowId,
            taskQueue,
            args: [secrets.prompt],
          });
          assert.equal(await started.result(), 'model-result');
          return started;
        });
        assert.deepEqual(await transport.flush(), {
          delivered: 7,
          dropped: 0,
          remaining: 0,
        });

        assert.deepEqual(attempts, [1, 2, 3]);
        assert.deepEqual(
          provider.requests,
          (['a', 'b', 'b'] as const).map((call) => ({
            call,
            prompt: secrets.prompt,
          })),
        );
        assert.equal(collector.requests.length, 2);
        assert.equal(collector.requests[0]?.body, collector.requests[1]?.body);
        assert.deepEqual(transport.losses, []);

        const events = collector.events();
        const models = events.flatMap((event) =>
          event.kind === 'model' ? [event] : [],
        );
        assert.equal(models.length, 7);
        assert.ok(models.every((event) => event.version === schema));
        const runId = handle.firstExecutionRunId;
        for (const { identity } of models) {
          assert.equal(identity.execution?.reference.runId, runId);
          assert.equal(identity.attempt?.execution.reference.runId, runId);
        }
        const firstOperation = models[0]?.identity.operation?.id;
        assert.equal(
          new Set(models.map(({ identity }) => identity.operation?.id)).size,
          2,
        );
        assert.deepEqual(
          models.map(({ identity, phase, observation }) => {
            const operation = identity.operation?.id;
            const attempt = [2, 3].find(
              (number) => identity.attempt?.id === `${operation}:${number}`,
            );
            const call = operation === firstOperation ? 'a' : 'b';
            return `${call} ${phase} ${observation.outcome} ${attempt}`;
          }),
          [
            'a provisional started 2',
            'a committed succeeded 2',
            'b provisional started 2',
            'b committed failed 2',
            'a committed succeeded 2',
            'b provisional started 3',
            'b committed succeeded 3',
          ],
        );
        const observationIds = models.map(({ observationId }) => observationId);
        assert.equal(new Set(observationIds).size, 3);
        assert.equal(observationIds[4], observationIds[1]);
        assert.notEqual(models[4]?.eventId, models[1]?.eventId);

        // Usage is totaled once for each observation ID, from committed events only.
        const usage = new Map<string, { input: number; output: number }>();
        for (const event of models) {
          const counts =
            event.version === 2
              ? semanticAuthoritativeTokenUsage(event)
              : event.phase === 'committed'
                ? event.observation
                : {};
          const { inputTokens: input, outputTokens: output } = counts;
          if (input === undefined || output === undefined) continue;
          usage.set(event.observationId, { input, output });
        }
        assert.deepEqual(
          [...usage.values()],
          [modelUsage.a, modelUsage.b].map(({ inputTokens, outputTokens }) => ({
            input: inputTokens,
            output: outputTokens,
          })),
        );
        const unknown = { source: 'unknown' };
        for (const event of models.slice(2, 4)) {
          assert.equal(event.observationId, observationIds[2]);
          if (event.version === 2) {
            assert.deepEqual(event.observation.usage, {
              inputTokens: unknown,
              outputTokens: unknown,
              cachedInputTokens: unknown,
              reasoningTokens: unknown,
            });
          } else {
            assert.ok(!('inputTokens' in event.observation));
            assert.ok(!('outputTokens' in event.observation));
          }
        }

        const history = await handle.fetchHistory();
        assert.equal(
          history.events?.find(
            (event) => event.activityTaskStartedEventAttributes,
          )?.activityTaskStartedEventAttributes?.attempt,
          3,
        );
        await Worker.runReplayHistory({ workflowsPath }, history, workflowId);
        assert.deepEqual(await transport.flush(), {
          delivered: 0,
          dropped: 0,
          remaining: 0,
        });
        assert.equal(provider.requests.length, 3);
        assert.equal(collector.requests.length, 2);
        assert.equal(collector.events().length, 7);

        for (const event of models) {
          context.diagnostic(
            `observation ${event.observationId} event ${event.eventId} ${event.phase} ${event.observation.outcome} attempt ${event.identity.attempt?.id.split(':').at(-1)}`,
          );
        }
      });
      await assertNoSecrets(secrets, provider, collector.requests, taskQueue);
    },
  );
}

test(
  'attributes a late observation to the timed-out attempt on an overlapping Worker',
  { timeout: 240_000 },
  async () => {
    const taskQueue = 'semantic-model-overlap';
    const secrets = createSecrets();
    await using provider = await startModelProvider(secrets);
    await using collector = await startCollector();
    const inFlight = Promise.withResolvers<void>();
    const secondStarted = Promise.withResolvers<void>();
    const firstReported = Promise.withResolvers<void>();
    const transports: ReturnType<typeof createTransport>[] = [];

    await withTemporal(async ({ client, native, address }) => {
      async function createWorker(
        identity: string,
        connection: NativeConnection,
      ) {
        const transport = createTransport(secrets.token, collector.url);
        const report = createModelReporter(2, transport.accept);
        const worker = await Worker.create({
          connection,
          workflowsPath,
          taskQueue,
          identity,
          // The held first attempt fills this slot, so the retry goes to the other Worker.
          maxConcurrentActivityTaskExecutions: 1,
          activities: {
            async overlappingModelCall(prompt: string) {
              const { attempt } = activityInfo();
              const request = {
                provider: { url: provider.url, apiKey: secrets.apiKey },
                report,
                call: 'a' as const,
                prompt,
              };
              if (attempt === 1) {
                await callModel({
                  ...request,
                  answered() {
                    inFlight.resolve();
                    return secondStarted.promise;
                  },
                });
                firstReported.resolve();
              } else {
                secondStarted.resolve();
                await firstReported.promise;
                await callModel(request);
              }
              return 'model-result';
            },
          },
        });
        return { worker, transport };
      }

      // The SDK allows one Worker for each task queue on a connection.
      const otherConnection = await NativeConnection.connect({ address });
      try {
        const first = await createWorker('overlap-first', native);
        await first.worker.runUntil(async () => {
          const handle = await client.workflow.start<
            typeof semanticModelOverlap
          >('semanticModelOverlap', {
            workflowId: 'model-overlap',
            taskQueue,
            args: [secrets.prompt],
          });
          await inFlight.promise;
          try {
            const second = await createWorker(
              'overlap-second',
              otherConnection,
            );
            await second.worker.runUntil(async () => {
              assert.equal(await handle.result(), 'model-result');
            });
            transports.push(second.transport);
          } finally {
            // A failure must not leave the first attempt holding its Worker open.
            secondStarted.resolve();
          }
          const history = await handle.fetchHistory();
          const started = history.events?.find(
            (event) => event.activityTaskStartedEventAttributes,
          )?.activityTaskStartedEventAttributes;
          assert.equal(started?.identity, 'overlap-second');
          assert.equal(started?.attempt, 2);
          assert.ok(started?.lastFailure?.timeoutFailureInfo);

          transports.unshift(first.transport);
          for (const transport of transports) {
            assert.deepEqual(await transport.flush(), {
              delivered: 2,
              dropped: 0,
              remaining: 0,
            });
          }
          const events = collector.events();
          const operation = events[0]?.identity.operation?.id;
          assert.deepEqual(
            events.map(({ identity }) => identity.attempt?.id),
            [1, 1, 2, 2].map((attempt) => `${operation}:${attempt}`),
          );
          assert.ok(
            events.every(
              ({ identity }) =>
                identity.execution?.reference.runId ===
                handle.firstExecutionRunId,
            ),
          );
          assert.equal(
            new Set(events.map(({ observationId }) => observationId)).size,
            2,
          );
          assert.equal(provider.requests.length, 2);
        });
      } finally {
        await otherConnection.close();
      }
    });
    await assertNoSecrets(secrets, provider, collector.requests, taskQueue);
  },
);

test(
  'loses an unflushed observation without a report when its process is killed',
  { timeout: 240_000 },
  async (context) => {
    const taskQueue = 'semantic-model-replacement';
    const secrets = createSecrets();
    await using provider = await startModelProvider(secrets);
    await using collector = await startCollector();
    // Kept by process and pipe, so interleaved chunks cannot split a secret.
    const childOutput: Record<string, string[]> = {};

    type Message = {
      type: 'ready' | 'observed' | 'flushed';
      observed?: SemanticEventV2[];
      flushed?: unknown;
      losses?: unknown[];
    };
    function startProcess(address: string, mode: 'hold' | 'complete') {
      const child = spawn(
        process.execPath,
        [
          '--import',
          'tsx',
          fileURLToPath(
            new URL('./semantic-model-process.ts', import.meta.url),
          ),
          address,
          taskQueue,
          provider.url,
          collector.url,
          mode,
        ],
        {
          cwd: fileURLToPath(new URL('./', import.meta.url)),
          env: {
            ...process.env,
            FIXTURE_PROVIDER_KEY: secrets.apiKey,
            FIXTURE_INGEST_TOKEN: secrets.token,
          },
          stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        },
      );
      for (const name of ['stdout', 'stderr'] as const) {
        const chunks: string[] = [];
        childOutput[`${mode} process ${name}`] = chunks;
        child[name]?.setEncoding('utf8').on('data', (chunk: string) => {
          chunks.push(chunk);
        });
      }
      let closed = false;
      const exited = once(child, 'close').finally(() => {
        closed = true;
      });
      const messages: Message[] = [];
      child.on('message', (message) => messages.push(message as Message));
      return {
        child,
        exited,
        async message(type: Message['type']) {
          const find = () => messages.find((message) => message.type === type);
          // A process can exit before its last message is read, so look first.
          await waitUntilReady(async () => {
            if (find()) return true;
            assert.equal(
              closed,
              false,
              Object.values(childOutput).flat().join(''),
            );
            return false;
          });
          return find()!;
        },
        async [Symbol.asyncDispose]() {
          if (child.exitCode === null && child.signalCode === null)
            child.kill('SIGKILL');
          await exited;
        },
      };
    }

    await withTemporal(async ({ client, native, address }) => {
      const workflows = await Worker.create({
        connection: native,
        workflowsPath,
        taskQueue,
      });
      await workflows.runUntil(async () => {
        await using held = startProcess(address, 'hold');
        await held.message('ready');
        const handle = await client.workflow.start<
          typeof semanticModelReplacement
        >('semanticModelReplacement', {
          workflowId: 'model-replacement',
          taskQueue,
          args: [secrets.prompt],
        });
        const lost = (await held.message('observed')).observed ?? [];
        assert.equal(lost.length, 2);
        assert.equal(collector.requests.length, 0);
        assert.equal(held.child.kill('SIGKILL'), true);
        assert.deepEqual(await held.exited, [null, 'SIGKILL']);

        await using replacement = startProcess(address, 'complete');
        assert.notEqual(replacement.child.pid, held.child.pid);
        assert.equal(await handle.result(), 'model-result');
        replacement.child.send('stop');
        const report = await replacement.message('flushed');
        assert.deepEqual(await replacement.exited, [0, null]);
        assert.deepEqual(report.flushed, {
          delivered: 2,
          dropped: 0,
          remaining: 0,
        });
        // Nothing can report the killed process's loss.
        assert.deepEqual(report.losses, []);

        const events = collector.events();
        assert.deepEqual(events, report.observed);
        const operation = events[0]?.identity.operation?.id;
        assert.equal(lost[0]?.identity.attempt?.id, `${operation}:1`);
        assert.equal(events[0]?.identity.attempt?.id, `${operation}:2`);
        assert.notEqual(events[0]?.observationId, lost[0]?.observationId);
        assert.notEqual(events[0]?.streamId, lost[0]?.streamId);
        assert.ok(
          collector.requests.every(
            ({ body }) => !body.includes(lost[0]!.observationId),
          ),
        );
        // The provider's log is the only trace: two requests, one reported dispatch.
        assert.equal(provider.requests.length, 2);
        assert.equal(
          new Set(events.map(({ observationId }) => observationId)).size,
          1,
        );
        context.diagnostic(
          `unreported observation ${lost[0]?.observationId}, reported observation ${events[0]?.observationId}`,
        );
      });
    });
    await assertNoSecrets(
      secrets,
      provider,
      collector.requests,
      taskQueue,
      childOutput,
    );
  },
);

test(
  'returns the Activity result and reports loss when the receiver or queue cannot take events',
  { timeout: 240_000 },
  async () => {
    const taskQueue = 'semantic-model-unavailable';
    const secrets = createSecrets();
    await using provider = await startModelProvider(secrets);
    await using collector = await startCollector();
    let report: ModelReporter;

    await withTemporal(async ({ client, native }) => {
      const worker = await Worker.create({
        connection: native,
        workflowsPath,
        taskQueue,
        activities: {
          async modelCall(prompt: string) {
            await callModel({
              provider: { url: provider.url, apiKey: secrets.apiKey },
              report,
              call: 'a',
              prompt,
            });
            return 'model-result';
          },
        },
      });
      await worker.runUntil(async () => {
        async function run(workflowId: string) {
          const handle = await client.workflow.start<typeof semanticModelCall>(
            'semanticModelCall',
            { workflowId, taskQueue, args: [secrets.prompt] },
          );
          assert.equal(await handle.result(), 'model-result');
        }
        const lost = { delivered: 0, dropped: 2, remaining: 0 };

        collector.behavior.unavailable = true;
        const unavailable = createTransport(secrets.token, collector.url);
        report = createModelReporter(2, unavailable.accept);
        await run('unavailable');
        assert.deepEqual(await unavailable.flush(), lost);
        assert.deepEqual(unavailable.losses, [['retry-exhausted', 2]]);
        assert.equal(collector.requests.length, 3);

        const refused = createTransport(secrets.token, await refusedUrl());
        report = createModelReporter(2, refused.accept);
        await run('refused');
        assert.deepEqual(await refused.flush(), lost);
        assert.deepEqual(refused.losses, [['retry-exhausted', 2]]);

        collector.behavior.unavailable = false;
        const full = createTransport(secrets.token, collector.url);
        report = createModelReporter(2, full.accept);
        const filler = createNativeSemanticProducer({
          capture: 'metadata',
          accept: full.accept,
        });
        const identity = nativeSemanticActivityIdentity('fixture', {
          activityId: 'filler',
          activityType: 'filler',
          attempt: 1,
          namespace: 'default',
          scheduledTimestampMs: 0,
          workflowExecution: { workflowId: 'filler', runId: randomUUID() },
        });
        assert.ok(identity);
        // The queue holds 128 events.
        for (let index = 0; index < 128; index++) {
          assert.equal(
            filler.observe({
              kind: 'tool',
              identity,
              observationId: `filler-${index}`,
              observation: { name: 'filler', outcome: 'succeeded' },
            }),
            'captured',
          );
        }
        await run('full-queue');
        assert.deepEqual(full.losses, [
          ['queue-full', 1],
          ['queue-full', 1],
        ]);
        for (const remaining of [64, 0]) {
          assert.deepEqual(await full.flush(), {
            delivered: 64,
            dropped: 0,
            remaining,
          });
        }
        assert.equal(collector.events().length, 128);
        assert.ok(collector.events().every(({ kind }) => kind === 'tool'));
        assert.equal(provider.requests.length, 3);
      });
    });
    await assertNoSecrets(secrets, provider, collector.requests, taskQueue);
  },
);

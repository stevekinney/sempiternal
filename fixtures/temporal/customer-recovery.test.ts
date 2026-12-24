import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { createServer, type ServerResponse } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test, type TestContext } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import {
  Client as GrpcClient,
  credentials,
  Server,
  ServerCredentials,
  type sendUnaryData,
  type ServerUnaryCall,
} from '@grpc/grpc-js';
import { Client, Connection, type WorkflowHandle } from '@temporalio/client';
import proto from '@temporalio/proto';
import {
  bundleWorkflowCode,
  DefaultLogger,
  NativeConnection,
  Runtime,
  Worker,
} from '@temporalio/worker';
import { CustomerProviderRejection } from 'sempiternal-web/server/worker';
import {
  assertRetryAllowed,
  createRecoverableSend,
  openReceiptStore,
} from '../../documentation/examples/native-model-activity/recovery.ts';
import type {
  RecoveryProcessMessage,
  RecoveryProcessOptions,
} from './customer-recovery-process.ts';
import type { customerActivityWorkflow } from './customer-worker-workflow.ts';
import { startTemporalServer, until } from './environment.ts';

const namespace = 'default';
const activityQueue = 'recovery-activities';
const workflowQueue = 'recovery-workflows';
const canary = `canary-credential-${randomUUID()}`;
/** Travels in every payload, to show that a scan can find one. */
const control = 'positive-control-input';
const processFile = fileURLToPath(
  new URL('./customer-recovery-process.ts', import.meta.url),
);

Runtime.install({ logger: new DefaultLogger('ERROR', () => {}) });

type Post = { key: string; performed: boolean; receipt?: string };

/** A fake provider with a lookup. It runs here, so its count outlives a kill. */
async function startProvider() {
  const posts: Post[] = [];
  let rejections = 0;
  let held:
    | { received: PromiseWithResolvers<void>; release: Promise<void> }
    | undefined;
  const server = createServer((request, response) => {
    const answer = (status: number, body: object, to: ServerResponse) => {
      to.writeHead(status, { 'content-type': 'application/json' });
      to.end(JSON.stringify(body));
    };
    request.resume();
    if (request.headers.authorization !== `Bearer ${canary}`)
      return answer(401, {}, response);
    if (request.method === 'GET') {
      const key = request.url!.split('/').at(-1);
      const found = posts.find((post) => post.key === key && post.performed);
      return found
        ? answer(200, { receipt: found.receipt }, response)
        : answer(404, {}, response);
    }
    const key = String(request.headers['idempotency-key']);
    if (rejections) {
      rejections--;
      posts.push({ key, performed: false });
      return answer(429, {}, response);
    }
    const receipt = `receipt_${randomUUID().replaceAll('-', '')}`;
    posts.push({ key, performed: true, receipt });
    const holding = held;
    held = undefined;
    if (!holding) return answer(200, { receipt }, response);
    holding.received.resolve();
    void holding.release.then(() => answer(200, { receipt }, response));
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    address,
    posts,
    rejectNext() {
      rejections++;
    },
    /** Accept the next request and keep its response until `release`. */
    holdNext() {
      const received = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      held = { received, release: release.promise };
      return { received: received.promise, release: release.resolve };
    },
    close() {
      server.closeAllConnections();
      server.close();
    },
  };
}

/**
 * Forwards a Worker's calls, and can withhold the answer to one Activity
 * completion after the server has accepted it.
 */
async function startProxy(address: string) {
  const upstream = new GrpcClient(address, credentials.createInsecure());
  const server = new Server();
  const bytes = (value: Buffer) => value;
  let withheld: PromiseWithResolvers<void> | undefined;
  const { methods } = proto.temporal.api.workflowservice.v1
    .WorkflowService as unknown as { methods: Record<string, unknown> };
  const definitions = Object.fromEntries(
    Object.keys(methods).map((method) => [
      method,
      {
        path: `/temporal.api.workflowservice.v1.WorkflowService/${method}`,
        requestStream: false,
        responseStream: false,
        requestSerialize: bytes,
        requestDeserialize: bytes,
        responseSerialize: bytes,
        responseDeserialize: bytes,
      },
    ]),
  );
  server.addService(
    definitions,
    Object.fromEntries(
      Object.entries(definitions).map(([method, { path }]) => [
        method,
        (
          call: ServerUnaryCall<Buffer, Buffer>,
          callback: sendUnaryData<Buffer>,
        ) => {
          const forwarded = upstream.makeUnaryRequest<Buffer, Buffer>(
            path,
            bytes,
            bytes,
            call.request,
            call.metadata,
            { deadline: call.getDeadline() },
            (error, response) => {
              if (error) return callback(error);
              if (withheld && method === 'RespondActivityTaskCompleted') {
                withheld.resolve();
                withheld = undefined;
                return;
              }
              callback(null, response!);
            },
          );
          // A killed Worker's long poll must not take the next task.
          call.on('cancelled', () => forwarded.cancel());
        },
      ]),
    ),
  );
  const port = await new Promise<number>((resolve, reject) =>
    server.bindAsync(
      '127.0.0.1:0',
      ServerCredentials.createInsecure(),
      (error, bound) => (error ? reject(error) : resolve(bound)),
    ),
  );
  return {
    address: `127.0.0.1:${port}`,
    withholdNextCompletion() {
      withheld = Promise.withResolvers();
      return withheld.promise;
    },
    close() {
      server.forceShutdown();
      upstream.close();
    },
  };
}

type MessageOf<Type extends RecoveryProcessMessage['type']> = Extract<
  RecoveryProcessMessage,
  { type: Type } | { type: Type | 'ready' }
> & { type: Type };

const children = new Set<ReturnType<typeof spawn>>();
const childOutput: string[][] = [];

function startProcess(options: RecoveryProcessOptions) {
  const child = spawn(
    process.execPath,
    ['--import', 'tsx', processFile, JSON.stringify(options)],
    {
      cwd: fileURLToPath(new URL('./', import.meta.url)),
      env: { ...process.env, FIXTURE_PROVIDER_KEY: canary },
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    },
  );
  children.add(child);
  // Kept by pipe, so interleaved chunks cannot split a secret.
  for (const pipe of [child.stdout!, child.stderr!]) {
    const chunks: string[] = [];
    childOutput.push(chunks);
    pipe.setEncoding('utf8').on('data', (chunk: string) => chunks.push(chunk));
  }
  const messages: RecoveryProcessMessage[] = [];
  const waiting = new Set<() => void>();
  let closed = false;
  const wake = () => {
    for (const check of waiting) check();
  };
  child.on('message', (message) => {
    messages.push(message as RecoveryProcessMessage);
    wake();
  });
  const exited = once(child, 'close').then((status) => {
    closed = true;
    children.delete(child);
    wake();
    return status;
  });
  return {
    child,
    exited,
    message<Type extends RecoveryProcessMessage['type']>(
      type: Type,
      accepted: (message: MessageOf<Type>) => boolean = () => true,
    ) {
      return new Promise<MessageOf<Type>>((resolve, reject) => {
        const check = () => {
          const found = messages.find(
            (message) =>
              message.type === type && accepted(message as MessageOf<Type>),
          );
          if (!found && !closed) return;
          waiting.delete(check);
          if (found) resolve(found as MessageOf<Type>);
          else
            reject(
              new Error(
                `The Worker process exited before ${type}: ${childOutput.flat().join('')}`,
              ),
            );
        };
        waiting.add(check);
        check();
      });
    },
    async [Symbol.asyncDispose]() {
      if (child.exitCode === null && child.signalCode === null)
        child.kill('SIGKILL');
      await exited;
    },
  };
}

/** Every string in a History, with payload and failure bytes decoded. */
function decoded(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return Buffer.from(value).toString('utf8');
  if (!value || typeof value !== 'object') return '';
  return Object.entries(value)
    .map(([key, entry]) => `${key} ${decoded(entry)}`)
    .join('\n');
}

async function assertRefused(address: string) {
  const port = Number(address.split(':').at(-1));
  await assert.rejects(
    new Promise<void>((resolve, reject) => {
      const socket = connect({ host: '127.0.0.1', port });
      socket.once('connect', () => {
        socket.destroy();
        resolve();
      });
      socket.once('error', reject);
    }),
    { code: 'ECONNREFUSED' },
  );
}

const subtest = { timeout: 180_000 };

test('a model call survives a lost response and a killed Worker without paying twice', async (context) => {
  const directory = await mkdtemp(join(tmpdir(), 'customer-recovery-'));
  const storePath = join(directory, 'receipts.sqlite');
  const provider = await startProvider();
  const handles: WorkflowHandle<typeof customerActivityWorkflow>[] = [];
  const failures: unknown[] = [];
  let serverAddress = '';

  function row(operationId: string) {
    const database = new DatabaseSync(storePath, {
      readOnly: true,
      timeout: 5_000,
    });
    try {
      const found = database
        .prepare('SELECT * FROM receipts WHERE operation_id = ?')
        .get(operationId);
      return found && { ...found };
    } finally {
      database.close();
    }
  }
  const state = (operationId: string) =>
    String(row(operationId)?.state ?? 'none');
  const postsFor = (operationId: string) =>
    provider.posts.filter((post) => post.key === operationId);

  try {
    await using server = await startTemporalServer([namespace]);
    serverAddress = server.address;
    const connection = await Connection.connect({ address: server.address });
    const native = await NativeConnection.connect({ address: server.address });
    const client = new Client({ connection, namespace });
    const proxy = await startProxy(server.address);
    try {
      const workflowBundle = await bundleWorkflowCode({
        workflowsPath: fileURLToPath(
          new URL('./customer-worker-workflow.ts', import.meta.url),
        ),
        logger: Runtime.instance().logger,
      });
      const workflows = await Worker.create({
        connection: native,
        namespace,
        taskQueue: workflowQueue,
        workflowBundle,
      });

      const worker = async (options: Partial<RecoveryProcessOptions> = {}) => {
        const started = startProcess({
          address: server.address,
          namespace,
          taskQueue: activityQueue,
          storePath,
          providerUrl: `http://${provider.address}`,
          ...options,
        });
        await started.message('ready');
        return started;
      };
      type Running = Awaited<ReturnType<typeof worker>>;

      async function start(name: string, attempts = 3) {
        const handle = await client.workflow.start<
          typeof customerActivityWorkflow
        >('customerActivityWorkflow', {
          workflowId: `recovery-${name}`,
          taskQueue: workflowQueue,
          args: [
            {
              activity: 'charge',
              taskQueue: activityQueue,
              attempts,
              input: { amount: 7, note: control },
              heartbeatTimeout: '5s',
            },
          ],
        });
        handles.push(handle);
        return handle;
      }

      /** The result, or the Activity failure's type and reason. */
      async function outcome(handle: WorkflowHandle) {
        try {
          return { receipt: (await handle.result()) as string };
        } catch (error) {
          failures.push(error);
          type Link = { type?: string; details?: unknown[]; cause?: Link };
          let link = error as Link | undefined;
          while (link && !link.type) link = link.cause;
          return { type: link?.type, reason: link?.details?.[0] };
        }
      }

      /** The one writer of a fault line, so none can leave a field out. */
      function print(
        t: TestContext,
        fault: string,
        facts: { receipt: string; attempts: number; posts: number },
      ) {
        t.diagnostic(
          `fault="${fault}" receipt=${facts.receipt} attempts=${facts.attempts} posts=${facts.posts}`,
        );
      }

      /** Print what one fault left behind, and return it. */
      async function observed(
        t: TestContext,
        fault: string,
        handle: WorkflowHandle,
        operationId: string,
      ) {
        const { events } = await handle.fetchHistory();
        const started = events!.findLast(
          (event) => event.activityTaskStartedEventAttributes,
        );
        const facts = {
          receipt: state(operationId),
          attempts: started?.activityTaskStartedEventAttributes?.attempt ?? 0,
          posts: postsFor(operationId).length,
        };
        print(t, fault, facts);
        return facts;
      }

      /** Kill the first process at a barrier, then let a second one finish. */
      async function killed(
        t: TestContext,
        fault: string,
        name: string,
        {
          first = {},
          second = {},
          barrier = (held: Running) =>
            held.message('holding') as Promise<unknown>,
          resume,
        }: {
          first?: Partial<RecoveryProcessOptions>;
          second?: Partial<RecoveryProcessOptions>;
          barrier?: (held: Running) => Promise<unknown>;
          /** Drive the replacement, when it holds too. */
          resume?: (replacement: Running) => Promise<void>;
        },
      ) {
        await using held = await worker(first);
        const handle = await start(name);
        await barrier(held);
        const { operationId } = await held.message('attempt');
        const atKill = state(operationId);
        assert.equal(held.child.kill('SIGKILL'), true);
        assert.deepEqual(await held.exited, [null, 'SIGKILL']);
        await using replacement = await worker(second);
        assert.notEqual(replacement.child.pid, held.child.pid);
        await resume?.(replacement);
        const result = await outcome(handle);
        const facts = await observed(t, fault, handle, operationId);
        return { ...facts, atKill, result, handle, operationId };
      }

      const unknown = {
        type: 'CustomerProviderOutcomeUnknown',
        reason: undefined,
      };
      let completed: WorkflowHandle;
      let uncertain: { handle: WorkflowHandle; operationId: string };

      await workflows.runUntil(async () => {
        await context.test('killed before the claim', subtest, async (t) => {
          const found = await killed(t, 'before claim', 'before-claim', {
            first: { hold: 'before-claim' },
          });
          assert.equal(found.atKill, 'none');
          assert.equal(found.posts, 1);
          assert.equal(found.attempts, 2);
          assert.equal(found.receipt, 'completed');
          assert.deepEqual(found.result, {
            receipt: postsFor(found.operationId)[0]!.receipt,
          });
          completed = found.handle;
        });

        await context.test(
          'killed after the claim and before the request',
          subtest,
          async (t) => {
            const found = await killed(t, 'before request', 'before-request', {
              first: { hold: 'before-request' },
            });
            assert.equal(found.atKill, 'claimed');
            assert.deepEqual(found.result, unknown);
            assert.equal(found.posts, 0);
            assert.equal(found.attempts, 2);
            assert.equal(found.receipt, 'uncertain');
          },
        );

        await context.test(
          'killed after acceptance, with no lookup',
          subtest,
          async (t) => {
            const held = provider.holdNext();
            const found = await killed(t, 'after acceptance', 'accepted', {
              barrier: () => held.received,
            });
            assert.equal(found.atKill, 'claimed');
            assert.deepEqual(found.result, unknown);
            assert.equal(found.posts, 1);
            assert.equal(found.attempts, 2);
            assert.equal(found.receipt, 'uncertain');
            uncertain = found;
          },
        );

        await context.test(
          'killed after acceptance, with a lookup',
          subtest,
          async (t) => {
            const held = provider.holdNext();
            const found = await killed(
              t,
              'after acceptance with lookup',
              'looked-up',
              { second: { lookup: true }, barrier: () => held.received },
            );
            assert.deepEqual(found.result, {
              receipt: postsFor(found.operationId)[0]!.receipt,
            });
            assert.equal(found.posts, 1);
            assert.equal(found.attempts, 2);
            assert.equal(found.receipt, 'completed');
          },
        );

        await context.test(
          'killed after the receipt is stored',
          subtest,
          async (t) => {
            const found = await killed(t, 'after receipt', 'stored', {
              first: { hold: 'after-receipt' },
            });
            assert.equal(found.atKill, 'completed');
            assert.deepEqual(found.result, {
              receipt: postsFor(found.operationId)[0]!.receipt,
            });
            assert.equal(found.posts, 1);
            assert.equal(found.attempts, 2);
            assert.equal(found.receipt, 'completed');
          },
        );

        await context.test(
          'killed before it hears that Temporal accepted the completion',
          subtest,
          async (t) => {
            const accepted = proxy.withholdNextCompletion();
            const found = await killed(t, 'completion unheard', 'unheard', {
              first: { address: proxy.address },
              barrier: () => accepted,
            });
            assert.deepEqual(found.result, {
              receipt: postsFor(found.operationId)[0]!.receipt,
            });
            assert.equal(found.posts, 1);
            assert.equal(found.attempts, 1);
            assert.equal(found.receipt, 'completed');
          },
        );

        await context.test(
          'a retryable provider rejection releases the claim',
          subtest,
          async (t) => {
            await using running = await worker();
            provider.rejectNext();
            const handle = await start('rejected');
            const result = await outcome(handle);
            const { operationId } = await running.message('attempt');
            const facts = await observed(t, 'rejection', handle, operationId);
            assert.deepEqual(facts, {
              receipt: 'completed',
              attempts: 2,
              posts: 2,
            });
            const performed = postsFor(operationId).filter((x) => x.performed);
            assert.equal(performed.length, 1);
            assert.deepEqual(result, { receipt: performed[0]!.receipt });
          },
        );

        await context.test(
          'two processes claiming at once give one claim',
          subtest,
          async () => {
            const claimant = () =>
              startProcess({
                address: server.address,
                namespace,
                taskQueue: activityQueue,
                storePath,
                providerUrl: `http://${provider.address}`,
                claim: ['raced'],
              });
            await using first = claimant();
            await using second = claimant();
            await Promise.all([
              first.message('ready'),
              second.message('ready'),
            ]);
            // Both claims start while this holds the write lock, so they
            // overlap. A claim that reads before it locks sees no row twice.
            const lock = new DatabaseSync(storePath);
            try {
              lock.exec('BEGIN IMMEDIATE');
              first.child.send('go');
              second.child.send('go');
              await Promise.all([
                first.message('claiming'),
                second.message('claiming'),
              ]);
              // Room to get from the report into `claim`, well inside the
              // store's five second wait for the lock.
              await setTimeout(1_000);
              lock.exec('COMMIT');
            } finally {
              lock.close();
            }
            const [one, two] = await Promise.all([
              first.message('claimed'),
              second.message('claimed'),
            ]);
            assert.deepEqual([...one.statuses, ...two.statuses].sort(), [
              'claimed',
              'held',
            ]);
          },
        );

        /** The example's `send`, without a Worker around it. */
        function direct(
          operationId: string,
          {
            namespace: asNamespace = namespace,
            activityName = 'charge',
            scope = 'workspace-1',
            connectionScope = 'workspace-1',
            connectionId = 'connection-1',
            revision = 1,
            amount = 7,
            send = async (): Promise<string> => 'receipt-direct',
            lookup,
          }: {
            namespace?: string;
            activityName?: string;
            scope?: string;
            connectionScope?: string;
            connectionId?: string;
            revision?: number;
            amount?: number;
            send?: () => Promise<string>;
            lookup?: () => Promise<string | undefined>;
          } = {},
          store = openReceiptStore(storePath),
        ) {
          const call = createRecoverableSend({
            store,
            scope,
            Rejection: CustomerProviderRejection,
            currentAttempt: () => ({
              namespace: asNamespace,
              activityName,
              attemptNumber: 1,
            }),
            send,
            ...(lookup && { lookup }),
          });
          return call({
            input: { amount },
            credential: {
              connection: {
                scope: connectionScope,
                id: connectionId,
                revision,
              },
            },
            idempotencyKey: operationId,
            signal: new AbortController().signal,
          }).finally(() => store[Symbol.dispose]());
        }
        const rejection = (retryable: boolean) => (error: unknown) =>
          error instanceof CustomerProviderRejection &&
          error.retryable === retryable;
        // The guard reports any other error as `CustomerProviderOutcomeUnknown`.
        const outcomeUnknown = (error: unknown) =>
          !(error instanceof CustomerProviderRejection) &&
          (error as Error).message ===
            'The outcome of the provider request is unknown';
        let sends = 0;
        const counted = async () => {
          sends++;
          return 'receipt-direct';
        };
        const lost = async (): Promise<string> => {
          throw new Error('connection reset');
        };

        await context.test(
          'a record with another identity is refused and unchanged',
          subtest,
          async () => {
            await direct('identity-completed');
            await assert.rejects(direct('identity-uncertain', { send: lost }));
            const answer = Promise.withResolvers<string>();
            const inFlight = direct('identity-claimed', {
              send: () => answer.promise,
            });
            for (const operationId of [
              'identity-claimed',
              'identity-completed',
              'identity-uncertain',
            ]) {
              const before = row(operationId);
              for (const changed of [
                { namespace: 'other' },
                { activityName: 'other' },
                { scope: 'workspace-2' },
                { connectionScope: 'workspace-2' },
                { connectionId: 'connection-2' },
                { revision: 2 },
                { amount: 8 },
              ])
                await assert.rejects(
                  direct(operationId, {
                    ...changed,
                    send: counted,
                    lookup: counted,
                  }),
                  outcomeUnknown,
                );
              assert.deepEqual(row(operationId), before);
            }
            assert.equal(sends, 0);
            // Each variant differed from a claim that could still complete.
            answer.resolve('receipt-held');
            assert.equal(await inFlight, 'receipt-held');
          },
        );

        await context.test(
          'only the current holder and the host move a row',
          subtest,
          async () => {
            const identity = {
              operationId: 'transitions',
              namespace,
              scope: 'workspace-1',
              activityName: 'charge',
              connection: {
                scope: 'workspace-1',
                id: 'connection-1',
                revision: 1,
              },
              inputDigest: 'digest',
            };
            {
              using store = openReceiptStore(storePath);
              assert.deepEqual(store.claim(identity, 'first'), {
                status: 'claimed',
              });
              assert.deepEqual(store.claim(identity, 'second'), {
                status: 'held',
                owner: 'first',
              });
              assert.equal(store.release('transitions', 'second'), false);
              assert.equal(
                store.complete('transitions', 'second', 'late'),
                false,
              );
              assert.equal(store.reconcile('transitions', 'early'), false);
              assert.throws(() => assertRetryAllowed(store, 'transitions'));
              assert.equal(store.markUncertain('transitions', 'first'), true);
              assert.equal(
                store.complete('transitions', 'first', 'late'),
                false,
              );
              assert.equal(store.release('transitions', 'first'), false);
              assert.equal(state('transitions'), 'uncertain');
              assert.throws(() => assertRetryAllowed(store, 'transitions'));
              assertRetryAllowed(store, 'transitions', {
                acceptDuplicatePayment: true,
              });
              assert.equal(store.reconcile('transitions', 'looked-up'), true);
              assert.equal(store.reconcile('transitions', 'other'), false);
              assert.equal(store.markUncertain('transitions', 'first'), false);
              assert.deepEqual(store.read('transitions'), {
                state: 'completed',
                receipt: 'looked-up',
              });
              assert.throws(() =>
                assertRetryAllowed(store, 'transitions', {
                  acceptDuplicatePayment: true,
                }),
              );
              assertRetryAllowed(store, 'never-claimed');
            }

            // A lost response with a lookup, and with a failing one.
            assert.equal(
              await direct('lost-found', {
                send: lost,
                lookup: async () => 'receipt-found',
              }),
              'receipt-found',
            );
            assert.equal(state('lost-found'), 'completed');
            await assert.rejects(
              direct('lost-unreadable', {
                send: lost,
                lookup: async () => {
                  throw new Error('lookup down');
                },
              }),
            );
            assert.equal(state('lost-unreadable'), 'uncertain');

            // A claim that cannot be written sends nothing and can be retried.
            const closed = openReceiptStore(storePath);
            closed[Symbol.dispose]();
            await assert.rejects(
              direct(
                'unwritable',
                { send: counted },
                { ...closed, [Symbol.dispose]() {} },
              ),
              rejection(true),
            );
            assert.equal(sends, 0);
            assert.equal(state('unwritable'), 'none');
          },
        );

        await context.test(
          'a lookup that outlives its claim never returns the receipt of another request',
          subtest,
          async () => {
            for (const [operationId, amount] of [
              ['replaced-other', 8],
              ['replaced-same', 7],
            ] as const) {
              const answer = Promise.withResolvers<string>();
              const first = direct(operationId, { send: () => answer.promise });
              const found = Promise.withResolvers<undefined>();
              const recovering = direct(operationId, {
                send: counted,
                lookup: () => found.promise,
              });
              // The provider refuses the first request, which frees the record,
              // and another attempt claims it before the lookup answers.
              answer.reject(new CustomerProviderRejection({ retryable: true }));
              await assert.rejects(first, rejection(true));
              await direct(operationId, { amount });
              found.resolve(undefined);
              if (amount === 7)
                assert.equal(await recovering, 'receipt-direct');
              else await assert.rejects(recovering, outcomeUnknown);
              assert.equal(state(operationId), 'completed');
            }
            assert.equal(sends, 0);
          },
        );

        await context.test(
          'an attempt that finds another claim marks it uncertain',
          subtest,
          async () => {
            for (const [operationId, lookup] of [
              ['found-claimed', undefined],
              ['found-claimed-unfound', async () => undefined],
            ] as const) {
              const answer = Promise.withResolvers<string>();
              const live = direct(operationId, { send: () => answer.promise });
              await assert.rejects(
                direct(operationId, {
                  send: counted,
                  ...(lookup && { lookup }),
                }),
                outcomeUnknown,
              );
              assert.equal(state(operationId), 'uncertain');
              // The holder's receipt arrives after the row was settled.
              answer.resolve('receipt-live');
              await assert.rejects(live, outcomeUnknown);
              assert.equal(state(operationId), 'uncertain');
            }
            assert.equal(sends, 0);
          },
        );

        await context.test(
          'a retry check stops a claim that was not made yet',
          subtest,
          async () => {
            {
              using store = openReceiptStore(storePath);
              // A host that stopped before it started the retry asks again.
              assertRetryAllowed(store, 'superseded');
              assertRetryAllowed(store, 'superseded');
              assert.equal(store.reconcile('superseded', 'other'), false);
              assert.equal(store.read('superseded'), undefined);
            }
            await assert.rejects(
              direct('superseded', { send: counted }),
              rejection(false),
            );
            assert.equal(sends, 0);
            assert.equal(state('superseded'), 'none');
          },
        );

        await context.test(
          'the host can give up a claim that nothing will settle',
          subtest,
          async () => {
            const answer = Promise.withResolvers<string>();
            const live = direct('abandoned', { send: () => answer.promise });
            {
              using store = openReceiptStore(storePath);
              assert.throws(() =>
                assertRetryAllowed(store, 'abandoned', {
                  acceptDuplicatePayment: true,
                }),
              );
              assert.equal(store.abandon('abandoned'), true);
              assert.equal(store.abandon('abandoned'), false);
              assert.equal(store.abandon('never-abandoned'), false);
              assertRetryAllowed(store, 'abandoned', {
                acceptDuplicatePayment: true,
              });
            }
            // A holder that was still running cannot undo it.
            answer.resolve('receipt-late');
            await assert.rejects(live, outcomeUnknown);
            assert.equal(state('abandoned'), 'uncertain');
          },
        );

        await context.test(
          'a retry check refuses an attempt that had not claimed yet',
          subtest,
          async (t) => {
            // It sends no heartbeat, so it never hears that it timed out.
            await using running = await worker({
              hold: 'before-claim',
              silentFirstAttempt: true,
            });
            const handle = await start('superseded', 1);
            await running.message('holding');
            await outcome(handle);
            const { operationId } = await running.message('attempt');
            {
              using store = openReceiptStore(storePath);
              assertRetryAllowed(store, operationId);
            }
            running.child.send('release');
            await running.message('settled');
            const facts = await observed(
              t,
              'retry checked before claim',
              handle,
              operationId,
            );
            assert.deepEqual(facts, {
              receipt: 'none',
              attempts: 1,
              posts: 0,
            });
          },
        );

        await context.test(
          'a registration that expires before the claim sends nothing',
          subtest,
          async (t) => {
            await using running = await worker({ hold: 'before-claim' });
            const handle = await start('expired', 1);
            await running.message('holding');
            running.child.send('expire');
            const result = await outcome(handle);
            const { operationId } = await running.message('attempt');
            const facts = await observed(t, 'expired', handle, operationId);
            assert.deepEqual(result, {
              type: 'CustomerActivityUnavailable',
              reason: 'heartbeat_stale',
            });
            assert.deepEqual(facts, {
              receipt: 'none',
              attempts: 1,
              posts: 0,
            });
          },
        );

        await context.test(
          'a grant revoked after the receipt is stored refuses the retry',
          subtest,
          async (t) => {
            const found = await killed(t, 'grant revoked', 'grant-revoked', {
              first: { hold: 'after-receipt' },
              second: { hold: 'before-claim' },
              async resume(replacement) {
                await replacement.message('holding');
                replacement.child.send('revoke');
              },
            });
            assert.equal(found.atKill, 'completed');
            assert.deepEqual(found.result, {
              type: 'CustomerActivityRefused',
              reason: 'grant_revoked',
            });
            assert.equal(found.posts, 1);
            assert.equal(found.attempts, 2);
            assert.equal(found.receipt, 'completed');
          },
        );

        await context.test(
          'a connection revoked after the receipt is stored refuses the retry',
          subtest,
          async (t) => {
            const found = await killed(t, 'connection revoked', 'revoked', {
              first: { hold: 'after-receipt' },
              second: { connectionRevoked: true },
            });
            assert.equal(found.atKill, 'completed');
            assert.deepEqual(found.result, {
              type: 'CustomerActivityRefused',
              reason: 'connection_revoked',
            });
            assert.equal(found.posts, 1);
            assert.equal(found.attempts, 2);
            assert.equal(found.receipt, 'completed');
          },
        );

        await context.test(
          'a late response changes neither the row nor the outcome',
          subtest,
          async (t) => {
            await using running = await worker({ silentFirstAttempt: true });
            const held = provider.holdNext();
            const handle = await start('late');
            await held.received;
            const result = await outcome(handle);
            const { operationId } = await running.message('attempt');
            const before = row(operationId);
            held.release();
            await running.message(
              'settled',
              ({ attemptNumber }) => attemptNumber === 1,
            );
            const facts = await observed(
              t,
              'late response',
              handle,
              operationId,
            );
            assert.deepEqual(result, unknown);
            assert.deepEqual(facts, {
              receipt: 'uncertain',
              attempts: 2,
              posts: 1,
            });
            assert.deepEqual(row(operationId), before);
            assert.deepEqual(await outcome(handle), unknown);
          },
        );

        await context.test(
          'cancellation before the claim sends nothing',
          subtest,
          async (t) => {
            await using running = await worker({ hold: 'before-claim' });
            const handle = await start('cancel-early');
            await running.message('holding');
            await handle.cancel();
            await outcome(handle);
            const { operationId } = await running.message('attempt');
            const facts = await observed(
              t,
              'cancelled before claim',
              handle,
              operationId,
            );
            assert.deepEqual(facts, {
              receipt: 'none',
              attempts: 1,
              posts: 0,
            });
          },
        );

        await context.test(
          'cancellation after acceptance sends nothing more',
          subtest,
          async (t) => {
            await using running = await worker();
            const held = provider.holdNext();
            const posts = provider.posts.length;
            const handle = await start('cancel-late');
            await held.received;
            await handle.cancel();
            await outcome(handle);
            const { operationId } = await running.message('attempt');
            await until(
              'the uncertain row',
              async () => state(operationId),
              (found) => found === 'uncertain',
            );
            const facts = await observed(
              t,
              'cancelled after acceptance',
              handle,
              operationId,
            );
            held.release();
            assert.deepEqual(facts, {
              receipt: 'uncertain',
              attempts: 1,
              posts: 1,
            });
            // No request under any other key or connection either.
            assert.equal(provider.posts.length, posts + 1);
          },
        );

        await context.test(
          'a graceful stop lets the request finish',
          subtest,
          async (t) => {
            await using stopping = await worker();
            const held = provider.holdNext();
            const handle = await start('graceful');
            await held.received;
            stopping.child.send('stop');
            await stopping.message('draining');
            held.release();
            const result = await outcome(handle);
            const { operationId } = await stopping.message('attempt');
            const facts = await observed(
              t,
              'graceful stop',
              handle,
              operationId,
            );
            assert.deepEqual(await stopping.exited, [0, null]);
            assert.deepEqual(result, {
              receipt: postsFor(operationId)[0]!.receipt,
            });
            assert.deepEqual(facts, {
              receipt: 'completed',
              attempts: 1,
              posts: 1,
            });
            await using replacement = await worker();
            assert.ok('receipt' in (await outcome(await start('after-stop'))));
            replacement.child.send('stop');
            assert.deepEqual(await replacement.exited, [0, null]);
          },
        );

        await context.test(
          'an authorized retry is a new operation',
          subtest,
          async (t) => {
            const before = row(uncertain.operationId);
            {
              using store = openReceiptStore(storePath);
              assert.throws(() =>
                assertRetryAllowed(store, uncertain.operationId),
              );
              assertRetryAllowed(store, uncertain.operationId, {
                acceptDuplicatePayment: true,
              });
            }
            await using running = await worker();
            const posts = provider.posts.length;
            const handle = await start('authorized-retry');
            assert.ok('receipt' in (await outcome(handle)));
            const { operationId } = await running.message('attempt');
            await observed(t, 'authorized retry', handle, operationId);
            assert.notEqual(operationId, uncertain.operationId);
            assert.deepEqual(
              provider.posts.slice(posts).map(({ key }) => key),
              [operationId],
            );
            assert.deepEqual(row(uncertain.operationId), before);
          },
        );

        await context.test(
          'a Workflow reset while the Activity is pending sends again',
          subtest,
          async (t) => {
            await using running = await worker();
            const posts = provider.posts.length;
            const held = provider.holdNext();
            const handle = await start('reset');
            await held.received;
            const { operationId } = await running.message('attempt');
            // History has no started event while a retryable attempt is
            // pending, and a reset drops it, so read its number now.
            const { raw } = await handle.describe();
            const pending = raw.pendingActivities![0]!.attempt!;
            // A Workflow Task that completes after the Activity was scheduled.
            await handle.signal('wake');
            const { events } = await until(
              'a Workflow Task after the Activity was scheduled',
              () => handle.fetchHistory(),
              (history) => {
                const scheduled = history.events!.findIndex(
                  (event) => event.activityTaskScheduledEventAttributes,
                );
                return history
                  .events!.slice(scheduled)
                  .some((event) => event.workflowTaskCompletedEventAttributes);
              },
            );
            const { runId } =
              await connection.workflowService.resetWorkflowExecution({
                namespace,
                workflowExecution: {
                  workflowId: handle.workflowId,
                  runId: handle.firstExecutionRunId,
                },
                workflowTaskFinishEventId: events!.findLast(
                  (event) => event.workflowTaskCompletedEventAttributes,
                )!.eventId,
                requestId: randomUUID(),
              });
            const reset = client.workflow.getHandle<
              typeof customerActivityWorkflow
            >(handle.workflowId, runId);
            handles.push(reset);
            assert.ok('receipt' in (await outcome(reset)));
            // The reset cancels the first Run's attempt, which settles its row.
            await until(
              'the uncertain row',
              async () => state(operationId),
              (found) => found === 'uncertain',
            );
            held.release();
            // The new Run has its own `operationId`, so it finds no record.
            const keys = provider.posts.slice(posts).map(({ key }) => key);
            assert.equal(keys.length, 2);
            assert.equal(keys[0], operationId);
            assert.notEqual(keys[1], operationId);
            const first = {
              receipt: state(operationId),
              attempts: pending,
              posts: postsFor(operationId).length,
            };
            print(t, 'reset while pending, first Run', first);
            assert.deepEqual(first, {
              receipt: 'uncertain',
              attempts: 1,
              posts: 1,
            });
            assert.deepEqual(
              await observed(
                t,
                'reset while pending, new Run',
                reset,
                keys[1]!,
              ),
              { receipt: 'completed', attempts: 1, posts: 1 },
            );
          },
        );

        await context.test(
          'completed and uncertain Workflows replay without effects',
          subtest,
          async () => {
            const posts = provider.posts.length;
            const rows = () => {
              const database = new DatabaseSync(storePath, { readOnly: true });
              try {
                return database
                  .prepare('SELECT * FROM receipts ORDER BY operation_id')
                  .all();
              } finally {
                database.close();
              }
            };
            const before = rows();
            for (const handle of [completed, uncertain.handle])
              await Worker.runReplayHistory(
                { workflowBundle },
                await handle.fetchHistory(),
                handle.workflowId,
              );
            assert.equal(provider.posts.length, posts);
            assert.deepEqual(rows(), before);
          },
        );
      });

      await context.test('no credential is recorded', subtest, async (t) => {
        const receipt = provider.posts.find((post) => post.receipt)!.receipt!;
        const files = await Promise.all(
          (await readdir(directory)).map((file) =>
            readFile(join(directory, file), 'latin1'),
          ),
        );
        const sinks = {
          history: (
            await Promise.all(
              handles.map(async (handle) =>
                decoded(await handle.fetchHistory()),
              ),
            )
          ).join('\n'),
          failures: inspect(failures, {
            depth: Infinity,
            maxStringLength: Infinity,
          }),
          output: childOutput.map((chunks) => chunks.join('')).join('\n'),
          store: files.join('\n'),
        };
        const controls = {
          history: control,
          failures: 'CustomerProviderOutcomeUnknown',
          output: 'customer-recovery-process started',
          store: receipt,
        };
        for (const [sink, text] of Object.entries(sinks)) {
          assert.ok(
            text.includes(controls[sink as keyof typeof controls]),
            `${sink} scan found no control`,
          );
          assert.ok(!text.includes(canary), `the credential is in ${sink}`);
          t.diagnostic(`${sink}: ${text.length} characters, no credential`);
        }
        assert.ok(!sinks.store.includes(control), 'the input is in the store');
      });
    } finally {
      for (const child of children) child.kill('SIGKILL');
      proxy.close();
      await native.close();
      await connection.close();
    }
  } finally {
    for (const child of children) child.kill('SIGKILL');
    provider.close();
    await rm(directory, { recursive: true, force: true });
  }
  assert.equal(children.size, 0);
  await assertRefused(serverAddress);
  await assertRefused(provider.address);
});

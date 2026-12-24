import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import type { WorkerConnectionState } from '@lostgradient/backchannel/worker-contracts';
import { Context } from '@temporalio/activity';
import { Client, Connection, type WorkflowHandle } from '@temporalio/client';
import {
  bundleWorkflowCode,
  DefaultLogger,
  NativeConnection,
  Runtime,
  Worker,
  type LogEntry,
} from '@temporalio/worker';
import {
  createNativeSemanticProducer,
  nativeSemanticActivityIdentity,
  type SemanticEvent,
} from 'sempiternal-web/server';
import {
  createCustomerActivityGuard,
  createTemporalWorkerAdapter,
  customerActivityFailureTypes,
  CustomerProviderRejection,
  type CustomerActivityVerification,
  type TemporalWorkerAdapter,
} from 'sempiternal-web/server/worker';
import { createInMemoryEnrollment } from './customer-worker-enrollment.ts';
import type { customerActivityWorkflow } from './customer-worker-workflow.ts';
import { startTemporalServer, unlessAbandoned, until } from './environment.ts';

const namespace = 'default';
const activityQueue = 'authorized-activities';
const workflowQueue = 'authorized-workflows';
const workflowsPath = fileURLToPath(
  new URL('./customer-worker-workflow.ts', import.meta.url),
);

const canary = {
  credential: 'canary-credential-7f3a',
  verifier: 'canary-verifier-91bc',
  provider: 'canary-provider-55de',
};
/** Travels in every payload, to show that a scan can find one. */
const control = 'positive-control-payload';
const reference = { scope: 'workspace-1', id: 'connection-1' };

const logs: LogEntry[] = [];
Runtime.install({
  logger: new DefaultLogger('DEBUG', (entry) => void logs.push(entry)),
});

/** Every string in a History, with payload and failure bytes decoded. */
function decoded(value: unknown): string {
  if (typeof value === 'string') return value;
  if (value instanceof Uint8Array) return Buffer.from(value).toString('utf8');
  if (!value || typeof value !== 'object') return '';
  return Object.entries(value)
    .map(([key, entry]) => `${key} ${decoded(entry)}`)
    .join('\n');
}

const everything = (value: unknown) =>
  inspect(value, {
    depth: Infinity,
    maxArrayLength: Infinity,
    maxStringLength: Infinity,
  });

type Input = { amount: number; note: string };
/** What `send` is handed, read from the guard because the type is not public. */
type ProviderSend = Parameters<
  Parameters<
    ReturnType<typeof createCustomerActivityGuard<string>>['dispatch']
  >[0]['send']
>[0] & { input: Input };
type Behaviour = (send: ProviderSend) => Promise<string>;

function parseInput(input: unknown): Input {
  const { amount, note, ...extra } = input as Record<string, unknown>;
  if (
    typeof amount !== 'number' ||
    typeof note !== 'string' ||
    Object.keys(extra).length
  )
    throw new Error('unexpected input');
  return { amount, note };
}

const succeed: Behaviour = async () => 'charged';
/** A careless provider error, which repeats the credential it was given. */
const providerError = (credential: string, cause?: unknown) =>
  new Error(`${canary.provider} ${credential}`, { cause });
const hang: Behaviour = ({ credential, signal }) =>
  new Promise((_, reject) =>
    signal.addEventListener('abort', () =>
      reject(providerError(credential, signal.reason)),
    ),
  );

test(
  'a customer Activity is authorized on every attempt and never resent',
  { timeout: 180_000 },
  async (context) => {
    const connections: WorkerConnectionState[] = [
      { reference, revision: 1, status: 'available' },
    ];
    const credentials = new Map([
      [1, canary.credential],
      [2, `${canary.credential}-renewed`],
    ]);
    const verifications: CustomerActivityVerification[] = [];
    const sends: ProviderSend[] = [];
    const events: SemanticEvent[] = [];
    const failures: unknown[] = [];
    let resolutions = 0;
    let verifierDown = false;
    let behaviour = succeed;
    // What each Workflow was admitted under, which the host knows before it starts.
    const admitted = new Map<string, number>();

    const guard = createCustomerActivityGuard<string>({
      async verify(verification) {
        verifications.push(verification);
        if (verifierDown) throw new Error(canary.verifier);
        const binding = {
          namespace,
          activityName: 'charge',
          principal: 'owner-1',
          scope: 'workspace-1',
          installationId: 'installation-1',
          connection: {
            reference,
            revision: admitted.get(verification.workflowId!)!,
          },
          hostNote: canary.verifier,
        };
        return { ok: true, binding };
      },
      async resolveConnection({ revision }) {
        resolutions++;
        return credentials.get(revision);
      },
    });
    const producer = createNativeSemanticProducer({
      capture: 'metadata',
      accept(event) {
        events.push(event);
        return true;
      },
    });
    async function charge(input: unknown) {
      const activity = Context.current();
      const identity = nativeSemanticActivityIdentity(
        'fixture',
        activity.info,
      )!;
      // The producer is handed every canary and the guard's own failure, so
      // the events scan fails if it ever carries more than the listed fields.
      const report = (outcome: 'succeeded' | 'failed', error?: unknown) => {
        const observation = {
          name: 'charge',
          outcome,
          error,
          ...canary,
        };
        assert.equal(
          producer.observe({
            kind: 'tool',
            identity,
            observationId: identity.attempt!.id,
            observation,
          }),
          'captured',
        );
      };
      // Temporal delivers cancellation only to an Activity that heartbeats.
      const beating = setInterval(() => activity.heartbeat(), 200);
      try {
        const result = await guard.dispatch({
          input,
          parseInput,
          send: (send) => {
            sends.push(send);
            return behaviour(send);
          },
        });
        report('succeeded');
        return result;
      } catch (error) {
        failures.push(error);
        report('failed', error);
        throw error;
      } finally {
        clearInterval(beating);
      }
    }

    let adapter: TemporalWorkerAdapter | undefined;
    const receiver = createInMemoryEnrollment({
      principal: 'owner-1',
      scope: 'workspace-1',
      approved: ['charge'],
      connections,
      localPermission: () => adapter?.localPermission() ?? 'disabled',
    });
    const workflowBundle = await bundleWorkflowCode({
      workflowsPath,
      logger: Runtime.instance().logger,
    });

    await using server = await startTemporalServer([namespace]);
    context.signal.throwIfAborted();
    const connection = await Connection.connect({ address: server.address });
    const native = await NativeConnection.connect({ address: server.address });
    const client = new Client({ connection, namespace });
    try {
      adapter = createTemporalWorkerAdapter({
        connection: native,
        namespace,
        taskQueue: activityQueue,
        principal: 'owner-1',
        scope: 'workspace-1',
        installationId: 'installation-1',
        bindingId: 'binding-1',
        workerId: 'customer-worker-1',
        deployment: { name: 'customer-fixture', buildId: 'build-1' },
        concurrency: 4,
        shutdownGraceTime: '30s',
        enrollment: receiver.enrollment,
        resolveCapabilities: () => ({
          capabilities: ['cancellation', 'graceful-drain'],
          activities: { charge },
          connections: [
            {
              kind: 'model',
              reference,
              summary: { label: 'Fixture', availability: 'available' },
            },
          ],
        }),
      });
      const worker = adapter;
      // An abandoned test must not start a Worker after its cleanup.
      const startWorker = () => {
        context.signal.throwIfAborted();
        return worker.startWorker();
      };
      const workflows = await Worker.create({
        connection: native,
        namespace,
        taskQueue: workflowQueue,
        workflowBundle,
      });
      const scenarios = async () => {
        const handles: WorkflowHandle[] = [];
        const chains: unknown[] = [];
        async function start(
          id: string,
          { revision = connections[0]!.revision, attempts = 3 } = {},
        ) {
          const workflowId = `customer-authorization-${id}`;
          admitted.set(workflowId, revision);
          const handle = await client.workflow.start<
            typeof customerActivityWorkflow
          >('customerActivityWorkflow', {
            workflowId,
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
        /** The Activity failure's type and reason, from the failure chain. */
        async function failed(handle: WorkflowHandle) {
          let chain: unknown;
          await assert.rejects(handle.result(), (error) => {
            chain = error;
            return true;
          });
          chains.push(chain);
          type Link = { type?: string; details?: unknown[]; cause?: Link };
          let link: Link | undefined = chain as Link;
          while (link && !link.type) link = link.cause;
          return { type: link?.type, reason: link?.details?.[0] };
        }
        /** How many provider calls, resolutions and verifications `work` made. */
        async function counted(label: string, work: () => Promise<void>) {
          const before = [sends.length, resolutions, verifications.length];
          await work();
          const made = {
            provider: sends.length - before[0]!,
            resolver: resolutions - before[1]!,
            verifier: verifications.length - before[2]!,
          };
          context.diagnostic(`${label}: ${JSON.stringify(made)}`);
          return made;
        }
        const sent = (count: number) =>
          until(
            'the send',
            async () => sends.length,
            (seen) => seen === count,
          );

        await startWorker();

        assert.deepEqual(
          await counted('a valid operation', async () => {
            assert.equal(await (await start('valid')).result(), 'charged');
          }),
          { provider: 1, resolver: 1, verifier: 2 },
        );

        assert.deepEqual(
          await counted('a retryable provider rejection', async () => {
            let rejections = 0;
            behaviour = async (send) => {
              if (!rejections++)
                throw new CustomerProviderRejection({ retryable: true });
              return succeed(send);
            };
            assert.equal(await (await start('rejected')).result(), 'charged');
          }),
          { provider: 2, resolver: 2, verifier: 4 },
        );

        assert.deepEqual(
          await counted('a lost provider response', async () => {
            behaviour = async ({ credential }) => {
              throw providerError(credential);
            };
            assert.deepEqual(await failed(await start('lost')), {
              type: customerActivityFailureTypes.outcomeUnknown,
              reason: undefined,
            });
          }),
          { provider: 1, resolver: 1, verifier: 2 },
        );

        behaviour = hang;
        const aborts: [string, (handle: WorkflowHandle) => Promise<unknown>][] =
          [
            ['temporal-cancellation', (handle) => handle.cancel()],
            [
              'cancel',
              () =>
                worker.cancel(sends.at(-1)!.idempotencyKey, {
                  signal: new AbortController().signal,
                  currentAuthority: () => ({ ok: true }),
                }),
            ],
          ];
        for (const [name, abort] of aborts)
          assert.deepEqual(
            await counted(`${name} after the send`, async () => {
              const expected = sends.length + 1;
              const handle = await start(name);
              await sent(expected);
              await abort(handle);
              await failed(handle);
              const history = await handle.fetchHistory();
              const activity = history.events!.filter(
                (event) =>
                  event.activityTaskStartedEventAttributes ||
                  event.activityTaskFailedEventAttributes,
              );
              assert.equal(
                activity[0]!.activityTaskStartedEventAttributes!.attempt,
                1,
              );
              assert.equal(
                activity[1]!.activityTaskFailedEventAttributes!.failure!
                  .applicationFailureInfo!.type,
                customerActivityFailureTypes.outcomeUnknown,
              );
            }),
            { provider: 1, resolver: 1, verifier: 2 },
          );

        behaviour = succeed;
        assert.deepEqual(
          await counted('revocation, then a new consent', async () => {
            connections[0] = { ...connections[0]!, status: 'revoked' };
            assert.deepEqual(await failed(await start('revoked')), {
              type: customerActivityFailureTypes.refused,
              reason: 'connection_revoked',
            });
            connections[0] = { reference, revision: 2, status: 'available' };
            assert.deepEqual(
              await failed(await start('admitted-before', { revision: 1 })),
              {
                type: customerActivityFailureTypes.refused,
                reason: 'connection_revision_changed',
              },
            );
            assert.equal(
              await (await start('admitted-after')).result(),
              'charged',
            );
          }),
          { provider: 1, resolver: 1, verifier: 4 },
        );

        const restarted = await counted('a Worker restart', async () => {
          verifierDown = true;
          const handle = await start('restart', { attempts: 100 });
          const asked = verifications.length;
          await until(
            'a refused attempt',
            async () => verifications.length,
            (count) => count > asked,
          );
          await worker.stopWorker();
          const before = verifications.length;
          verifierDown = false;
          await startWorker();
          assert.equal(await handle.result(), 'charged');
          assert.equal(verifications.length, before + 2);
          assert.ok(verifications.at(-1)!.attemptNumber > 1);
        });
        assert.equal(restarted.provider, 1);

        // Last, because it stops the Worker.
        assert.deepEqual(
          await counted('drain after the send', async () => {
            behaviour = hang;
            const expected = sends.length + 1;
            const handle = await start('drain');
            await sent(expected);
            const deadline = new AbortController();
            const draining = worker.drain({
              signal: deadline.signal,
              currentAuthority: () => ({ ok: true }),
            });
            deadline.abort();
            await assert.rejects(draining);
            assert.deepEqual(await failed(handle), {
              type: customerActivityFailureTypes.outcomeUnknown,
              reason: undefined,
            });
            await worker.untilStopped();
          }),
          { provider: 1, resolver: 1, verifier: 2 },
        );
        // Anything Temporal would still retry has had time to arrive.
        const settled = sends.length;
        await startWorker();
        await setTimeout(2_000);
        assert.equal(sends.length, settled);

        const sinks = {
          history: (
            await Promise.all(
              handles.map(async (handle) =>
                decoded(await handle.fetchHistory()),
              ),
            )
          ).join('\n'),
          failures: everything([chains, failures]),
          logs: everything(logs),
          events: everything(events),
        };
        const controls = {
          history: control,
          failures: customerActivityFailureTypes.outcomeUnknown,
          logs: customerActivityFailureTypes.outcomeUnknown,
          events: 'charge',
        };
        for (const [sink, text] of Object.entries(sinks)) {
          assert.ok(
            text.includes(controls[sink as keyof typeof controls]),
            `${sink} scan found no control`,
          );
          for (const [name, secret] of Object.entries(canary))
            assert.ok(!text.includes(secret), `${name} canary in ${sink}`);
          context.diagnostic(
            `${sink}: ${text.length} characters scanned, control found, no canary`,
          );
        }
        assert.ok(events.length >= handles.length);
      };
      await workflows.runUntil(() =>
        unlessAbandoned(context.signal, scenarios),
      );
    } finally {
      await adapter?.stopWorker();
      await native.close();
      await connection.close();
    }
  },
);

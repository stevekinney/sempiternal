import assert from 'node:assert/strict';
import { once } from 'node:events';
import { connect, createServer, type AddressInfo, type Socket } from 'node:net';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  selectWorkerCandidate,
  type WorkerActivityRequest,
} from '@lostgradient/backchannel/worker-contracts';
import { Client, Connection } from '@temporalio/client';
import {
  bundleWorkflowCode,
  DefaultLogger,
  NativeConnection,
  Runtime,
  Worker,
} from '@temporalio/worker';
import {
  createTemporalWorkerAdapter,
  currentWorkerAttempt,
  TemporalWorkerError,
  type TemporalWorkerAdapter,
} from 'sempiternal-web/server/worker';
import { createInMemoryEnrollment } from './customer-worker-enrollment.ts';
import type { customerActivityWorkflow } from './customer-worker-workflow.ts';
import { startTemporalServer, unlessAbandoned, until } from './environment.ts';

const namespace = 'default';
const activityQueue = 'customer-activities';
const workflowQueue = 'customer-workflows';
const workflowsPath = fileURLToPath(
  new URL('./customer-worker-workflow.ts', import.meta.url),
);

// Refused and cancelled attempts are expected here. Report them only on failure.
const workerLogs: string[] = [];
Runtime.install({
  logger: new DefaultLogger('WARN', ({ level, message }) => {
    workerLogs.push(`${level} ${message.split('\n')[0]?.slice(0, 320)}`);
  }),
});

/** A TCP relay to the server that the fixture can cut and restore. */
async function startRelay(address: string) {
  const { hostname, port } = new URL(`tcp://${address}`);
  const sockets = new Set<Socket>();
  let cut = false;
  const relay = createServer((client) => {
    if (cut) return void client.destroy();
    const upstream = connect(Number(port), hostname);
    for (const socket of [client, upstream]) {
      sockets.add(socket);
      socket.on('error', () => {});
      socket.on('close', () => {
        sockets.delete(socket);
        client.destroy();
        upstream.destroy();
      });
    }
    client.pipe(upstream).pipe(client);
  });
  relay.listen(0, '127.0.0.1');
  await once(relay, 'listening');
  const drop = () => {
    for (const socket of sockets) socket.destroy();
  };
  return {
    address: `127.0.0.1:${(relay.address() as AddressInfo).port}`,
    cut(value: boolean) {
      cut = value;
      if (value) drop();
    },
    close() {
      drop();
      relay.close();
    },
  };
}

test(
  'a customer Worker is eligible while it polls, drains, and fails closed',
  { timeout: 180_000 },
  async (context) => {
    // Hold the first Activity Worker's `run`, so it exists and does not poll.
    const created = Promise.withResolvers<void>();
    const polling = Promise.withResolvers<void>();
    const create = Worker.create.bind(Worker);
    let holdRun = true;
    context.mock.method(
      Worker,
      'create',
      async (options: Parameters<typeof create>[0]) => {
        const built = await create(options);
        if (holdRun && options.taskQueue === activityQueue) {
          holdRun = false;
          const run = built.run.bind(built);
          built.run = async () => {
            await polling.promise;
            return run();
          };
          created.resolve();
        }
        return built;
      },
    );
    const release = Promise.withResolvers<void>();
    const operations: string[] = [];
    const calls: string[] = [];
    let adapter: TemporalWorkerAdapter | undefined;
    const receiver = createInMemoryEnrollment({
      principal: 'owner-1',
      scope: 'workspace-1',
      approved: ['charge', 'hold', 'interrupted', 'absent'],
      localPermission: () => adapter?.localPermission() ?? 'disabled',
    });
    const workflowBundle = await bundleWorkflowCode({
      workflowsPath,
      logger: Runtime.instance().logger,
    });
    // Module paths, not source text: the SDK's own code names its packages.
    const modules = [
      ...workflowBundle.code.matchAll(/^\/\*\*\*\/ "([^"]+)"/gm),
    ].map((match) => match[1]!);
    assert.ok(modules.some((id) => id.endsWith('dist/approval-workflow.js')));
    assert.deepEqual(
      modules.filter((id) =>
        /@lostgradient[/+]backchannel|@temporalio[/+]worker|dist\/server\//.test(
          id,
        ),
      ),
      [],
    );

    await using server = await startTemporalServer([namespace]);
    context.signal.throwIfAborted();
    const connection = await Connection.connect({ address: server.address });
    const native = await NativeConnection.connect({ address: server.address });
    const client = new Client({ connection, namespace });
    const relay = await startRelay(server.address);
    const activityConnection = await NativeConnection.connect({
      address: relay.address,
    });
    try {
      adapter = createTemporalWorkerAdapter({
        connection: activityConnection,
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
          activities: {
            async charge() {
              calls.push('charge');
              return 'charged';
            },
            async hold() {
              const attempt = currentWorkerAttempt()!;
              await release.promise;
              // The shutdown grace time kept this attempt from cancellation.
              assert.equal(attempt.signal.aborted, false);
              assert.equal(attempt.currentAuthority().ok, true);
              return 'held';
            },
            async interrupted() {
              const attempt = currentWorkerAttempt()!;
              operations.push(attempt.operationId);
              if (operations.length === 1)
                await setTimeout(60_000, undefined, { signal: attempt.signal });
              return 'resumed';
            },
            // Implemented here but never approved by the receiver.
            async unapproved() {
              calls.push('unapproved');
              return 'unapproved';
            },
          },
        }),
      });
      const worker = adapter;
      // An abandoned test must not start a Worker after its cleanup.
      const startWorker = () => {
        context.signal.throwIfAborted();
        return worker.startWorker();
      };
      const request = (): WorkerActivityRequest => ({
        operationId: 'selection',
        principal: 'owner-1',
        scope: 'workspace-1',
        installationId: 'installation-1',
        expectedGeneration: receiver.records.at(-1)?.generation ?? 1,
        activity: 'charge',
        requiredCapabilities: ['cancellation'],
      });
      const eligible = () =>
        selectWorkerCandidate(request(), receiver.enrollment.readSnapshot()).ok;
      const pollers = async () =>
        (
          await connection.workflowService.describeTaskQueue({
            namespace,
            taskQueue: { name: activityQueue },
            taskQueueType: 2,
          })
        ).pollers?.map(({ identity }) => identity) ?? [];

      const workflows = await Worker.create({
        connection: native,
        namespace,
        taskQueue: workflowQueue,
        workflowBundle,
      });
      const scenarios = async () => {
        const start = (activity: string, id = activity, attempts = 1) =>
          client.workflow.start<typeof customerActivityWorkflow>(
            'customerActivityWorkflow',
            {
              workflowId: `customer-${id}`,
              taskQueue: workflowQueue,
              args: [{ activity, taskQueue: activityQueue, attempts }],
            },
          );

        assert.equal(eligible(), false);
        const starting = [startWorker(), startWorker()];
        await created.promise;
        // Registered and created, with several readiness checks gone by.
        await setTimeout(1_000);
        assert.equal(receiver.records.length, 1);
        assert.equal(worker.status().state, 'starting');
        assert.equal(worker.localPermission(), 'disabled');
        assert.equal(eligible(), false);
        assert.ok(!(await pollers()).includes('customer-worker-1'));
        polling.resolve();
        await Promise.all(starting);
        await startWorker();
        assert.equal(receiver.records.length, 1);
        assert.equal(eligible(), true);
        await until('the Activity poller', pollers, (identities) =>
          identities.includes('customer-worker-1'),
        );
        assert.deepEqual(receiver.records[0]!.accepted.activities, [
          'charge',
          'hold',
          'interrupted',
        ]);
        assert.equal(await (await start('charge')).result(), 'charged');

        // Neither an unapproved local Activity nor an approved remote one runs.
        for (const name of ['unapproved', 'absent'])
          await assert.rejects((await start(name)).result(), (error) => {
            assert.match(
              String((error as { cause?: { cause?: unknown } }).cause?.cause),
              /is not registered on this Worker/,
            );
            return true;
          });
        assert.deepEqual(calls, ['charge']);

        const interrupted = await start('interrupted', 'interrupted', 2);
        await until(
          'the interruptible attempt',
          async () => operations,
          (seen) => seen.length === 1,
        );
        await worker.cancel(operations[0]!, {
          signal: new AbortController().signal,
          currentAuthority: () => ({ ok: true }),
        });
        assert.equal(await interrupted.result(), 'resumed');
        assert.equal(operations.length, 2);
        assert.equal(operations[1], operations[0]);

        const held = await start('hold');
        await until(
          'the held attempt',
          async () => worker.status().inFlight,
          (inFlight) => inFlight === 1,
        );
        const stopping = Promise.all([
          worker.stopWorker(),
          worker.stopWorker(),
        ]);
        assert.equal(worker.status().state, 'draining');
        assert.equal(eligible(), false);
        const waiting = await start('charge', 'during-drain');
        const pending = await until(
          'the unclaimed Activity',
          () => waiting.describe(),
          (value) => !!value.raw.pendingActivities?.length,
        );
        release.resolve();
        await stopping;
        await worker.stopWorker();
        assert.equal(await held.result(), 'held');
        assert.equal(worker.status().state, 'stopped');
        assert.equal(worker.status().inFlight, 0);
        // The draining Worker never took the request scheduled during the drain.
        assert.ok(!pending.raw.pendingActivities![0]!.lastStartedTime);
        assert.ok(
          !(await waiting.describe()).raw.pendingActivities![0]!
            .lastStartedTime,
        );
        assert.deepEqual(calls, ['charge']);

        await startWorker();
        assert.equal(worker.status().registration?.generation, 2);
        assert.equal(await waiting.result(), 'charged');

        receiver.revoke();
        assert.equal((await worker.untilStopped()).stopReason, 'grant_revoked');
        const authorityLost = (error: unknown) =>
          error instanceof TemporalWorkerError &&
          error.code === 'authority_lost';
        await assert.rejects(startWorker(), authorityLost);
        assert.equal(worker.localPermission(), 'disabled');

        receiver.revoke(false);
        await startWorker();
        const state = async () => worker.status().state;
        relay.cut(true);
        await until('the lost connection', state, (x) => x === 'disconnected');
        assert.equal(worker.localPermission(), 'disabled');
        assert.equal(eligible(), false);
        relay.cut(false);
        await until('the restored connection', state, (x) => x === 'ready');
        assert.equal(eligible(), true);
        receiver.expire();
        assert.equal(
          (await worker.untilStopped()).stopReason,
          'heartbeat_stale',
        );
        assert.deepEqual(calls, ['charge', 'charge']);
      };
      await workflows.runUntil(() =>
        unlessAbandoned(context.signal, scenarios),
      );
    } catch (error) {
      console.error(workerLogs.join('\n'));
      throw error;
    } finally {
      polling.resolve();
      release.resolve();
      // Let a held `run` start before it is stopped.
      await setTimeout(0);
      relay.cut(false);
      await adapter?.stopWorker();
      // The SDK refuses to close a connection that a live Worker still holds.
      await activityConnection.close();
      await native.close();
      await connection.close();
      relay.close();
    }
  },
);

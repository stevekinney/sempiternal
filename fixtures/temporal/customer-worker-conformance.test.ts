/**
 * The published Worker conformance kit, bridged through a real Temporal server
 * and the packed adapter. `tooling/test-packed-customer-worker.ts` copies this
 * file next to an installed archive and runs it there, not from the workspace.
 */
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { connect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import type { WorkerConnectionState } from '@lostgradient/backchannel/worker-contracts';
import {
  runWorkerConformance,
  workerConformanceScenarios,
  type WorkerConformanceEnvironment,
} from '@lostgradient/backchannel/worker-testing';
import { Client, Connection } from '@temporalio/client';
import { ApplicationFailure } from '@temporalio/common';
import {
  bundleWorkflowCode,
  DefaultLogger,
  NativeConnection,
  Runtime,
  Worker,
} from '@temporalio/worker';
import {
  createCustomerActivityGuard,
  createTemporalWorkerAdapter,
  CustomerProviderRejection,
  currentWorkerAttempt,
  type CustomerActivityBinding,
  type TemporalWorkerAdapter,
} from 'sempiternal-web/server/worker';
import { startTemporalServer } from 'sempiternal-web/testing/server';
import {
  createRecoverableSend,
  openReceiptStore,
} from '../../documentation/examples/native-model-activity/recovery.ts';
import {
  createConformanceReceiver,
  type ConformanceReceiverFaults,
} from './customer-conformance-receiver.ts';
import { createInMemoryEnrollment } from './customer-worker-enrollment.ts';
import type { customerActivityWorkflow } from './customer-worker-workflow.ts';

const namespace = 'default';
// Queues and Worker names are counted, not random, because the contract refuses
// an identifier shaped like a secret.
let nextSubject = 1;
const workflowQueue = 'conformance-workflows';
const [serverExecutable, archive] = process.argv.slice(2) as [string, string];
assert.ok(serverExecutable && archive, 'Run `pnpm test:customer-worker`');

// Refused and failed attempts are expected here.
Runtime.install({ logger: new DefaultLogger('ERROR') });
const workflowBundle = await bundleWorkflowCode({
  workflowsPath: fileURLToPath(
    new URL('./customer-worker-workflow.ts', import.meta.url),
  ),
  logger: Runtime.instance().logger,
});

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

/** The type and details of the Activity's failure, from a Workflow failure. */
function activityFailure(error: unknown) {
  type Link = { type?: string; details?: unknown[]; cause?: Link };
  let link: Link | undefined = error as Link;
  while (link && !link.type) link = link.cause;
  return { type: link?.type, details: link?.details };
}

/**
 * A server with its database in a new directory, and the Workflow Worker that
 * schedules Activities. Closing it proves the port and the directory are gone.
 */
async function startHost() {
  const directory = await mkdtemp(join(tmpdir(), 'conformance-state-'));
  const database = join(directory, 'temporal.sqlite');
  const start = (port?: number) =>
    startTemporalServer([namespace], {
      serverExecutable,
      database,
      ...(port !== undefined && { port }),
    });
  let server = await start();
  const { address } = server;
  const connection = await Connection.connect({ address });
  const native = await NativeConnection.connect({ address });
  const client = new Client({ connection, namespace });
  const workflows = await Worker.create({
    connection: native,
    namespace,
    taskQueue: workflowQueue,
    workflowBundle,
  });
  const running = workflows.run();
  const adapters = new Set<TemporalWorkerAdapter>();

  return {
    client,
    native,
    directory,
    adapters,
    async stopServer() {
      await server.close();
      await assertRefused(address);
    },
    async restartServer() {
      server = await start(Number(address.split(':').at(-1)));
      assert.equal(server.address, address);
    },
    /** Start one Activity in a Workflow of its own. */
    schedule(
      taskQueue: string,
      input: unknown,
      {
        attempts = 1,
        startToCloseTimeout = undefined as '10s' | undefined,
        workflowId = `conformance-${randomUUID()}`,
      } = {},
    ) {
      return client.workflow.start<typeof customerActivityWorkflow>(
        'customerActivityWorkflow',
        {
          workflowId,
          taskQueue: workflowQueue,
          args: [
            {
              activity: 'sendEmail',
              taskQueue,
              attempts,
              input,
              ...(startToCloseTimeout && { startToCloseTimeout }),
            },
          ],
        },
      );
    },
    async [Symbol.asyncDispose]() {
      await Promise.all([...adapters].map((adapter) => adapter.stopWorker()));
      workflows.shutdown();
      await running;
      await native.close();
      await connection.close();
      await server.close();
      await assertRefused(address);
      await rm(directory, { recursive: true, force: true });
      assert.equal(existsSync(directory), false);
    },
  };
}

type Host = Awaited<ReturnType<typeof startHost>>;

/** Where one kit `start` ran, as the adapter reported it from inside. */
type Started = { workflowId?: string; runId?: string; workerId: string };

/** The History of each kit `start` names its adapter as the one that ran it. */
async function assertStartedByAdapter(host: Host, started: Started[]) {
  for (const { workflowId, runId, workerId } of started) {
    const history = await host.client.workflow
      .getHandle(workflowId!, runId)
      .fetchHistory();
    assert.deepEqual(
      history.events?.flatMap(
        (event) => event.activityTaskStartedEventAttributes?.identity ?? [],
      ),
      [workerId],
    );
  }
}

/**
 * One subject: the receiver double, and a packed adapter that polls its own
 * queue. The kit's `start` is called only from the Activity that adapter polled.
 */
function createSubject(
  host: Host,
  environment: WorkerConformanceEnvironment,
  faults: ConformanceReceiverFaults,
  started: Started[],
) {
  const number = nextSubject++;
  const taskQueue = `conformance-activities-${number}`;
  const workerId = `conformance-worker-${number}`;
  const counted: WorkerConformanceEnvironment = {
    ...environment,
    adapterFor(installationId) {
      const engine = environment.adapterFor(installationId);
      return {
        ...engine,
        start(request, attempt, context) {
          const running = currentWorkerAttempt();
          assert.ok(running, 'the kit start ran outside the adapter');
          const { workflowId, runId } = running;
          started.push({ workflowId, runId, workerId });
          return engine.start(request, attempt, context);
        },
      };
    },
  };
  const [installation] = environment.installations;
  let adapter: TemporalWorkerAdapter | undefined;
  let polling: Promise<void> | undefined;
  const enrollment = createInMemoryEnrollment({
    principal: installation.ownerId,
    scope: installation.scopeId,
    approved: ['sendEmail'],
    localPermission: () => adapter?.localPermission() ?? 'disabled',
  });

  type Work = Parameters<
    ReturnType<WorkerConformanceEnvironment['adapterFor']>['start']
  >;
  async function sendEmail({
    request,
    attempt,
  }: {
    request: Work[0];
    attempt: Work[1];
  }) {
    const running = currentWorkerAttempt()!;
    try {
      await counted.adapterFor(request.installationId).start(request, attempt, {
        signal: running.signal,
        currentAuthority: () => running.currentAuthority(),
      });
    } catch {
      // The adapter passes an Activity's own error through, so it is replaced
      // here, before Temporal records it.
      throw ApplicationFailure.nonRetryable(
        'The Activity could not run',
        'ConformanceActivityFailed',
      );
    }
    return 'sent';
  }

  return createConformanceReceiver(counted, {
    faults,
    revoked(installationId) {
      if (installationId === installation.installationId) enrollment.revoke();
    },
    async run(request, attempt) {
      // The adapter serves one installation, and the kit dispatches only to it.
      assert.equal(request.installationId, installation.installationId);
      if (!adapter) {
        adapter = createTemporalWorkerAdapter({
          connection: host.native,
          namespace,
          taskQueue,
          principal: installation.ownerId,
          scope: installation.scopeId,
          installationId: installation.installationId,
          bindingId: installation.bindingId,
          workerId,
          deployment: { name: 'conformance', buildId: 'build-1' },
          concurrency: 4,
          shutdownGraceTime: '10s',
          enrollment: enrollment.enrollment,
          resolveCapabilities: () => ({ activities: { sendEmail } }),
        });
        host.adapters.add(adapter);
        polling = adapter.startWorker();
      }
      await polling;
      const handle = await host.schedule(taskQueue, { request, attempt });
      await handle.result();
    },
  });
}

const run = (
  host: Host,
  started: Started[],
  faults: ConformanceReceiverFaults = {},
  scenarios?: readonly string[],
) =>
  runWorkerConformance(
    (environment) => createSubject(host, environment, faults, started),
    // The kit keeps no deadline, so this names the step that hangs.
    { signal: AbortSignal.timeout(240_000), ...(scenarios && { scenarios }) },
  );

test('the archive under test is the one installed here', (context) => {
  const installed = realpathSync(
    fileURLToPath(new URL('../../', import.meta.url)),
  );
  const version = (name: string, entry = name) => {
    const resolved = realpathSync(fileURLToPath(import.meta.resolve(entry)));
    assert.ok(resolved.startsWith(installed + sep), resolved);
    const marker = `${sep}node_modules${sep}${name.replace('/', sep)}${sep}`;
    const root = resolved.slice(
      0,
      resolved.lastIndexOf(marker) + marker.length,
    );
    return (
      JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
        version: string;
      }
    ).version;
  };
  const web = version('sempiternal-web', 'sempiternal-web/server/worker');
  const contract = version(
    '@lostgradient/backchannel',
    '@lostgradient/backchannel/worker-testing',
  );
  const worker = version('@temporalio/worker');
  assert.equal(contract, '0.5.0');
  const digest = createHash('sha256')
    .update(readFileSync(archive))
    .digest('hex');
  context.diagnostic(`sempiternal-web ${web}`);
  context.diagnostic(`@lostgradient/backchannel ${contract}`);
  context.diagnostic(`@temporalio/worker ${worker}`);
  context.diagnostic(`archive sha256 ${digest}`);
});

test(
  'every Worker conformance scenario passes through Temporal',
  { timeout: 300_000 },
  async (context) => {
    await using host = await startHost();
    const started: Started[] = [];
    const results = await run(host, started);
    const names = workerConformanceScenarios.map(({ name }) => name);
    assert.deepEqual(
      results.map(({ scenario }) => scenario),
      names,
    );
    for (const name of names)
      await context.test(name, () => {
        const result = results.find(({ scenario }) => scenario === name);
        assert.deepEqual(result, { scenario: name, passed: true });
      });

    await context.test(
      'History names the adapter for every start',
      async () => {
        const effects = workerConformanceScenarios.reduce(
          (total, { effectCount }) => total + effectCount,
          0,
        );
        assert.equal(started.length, effects);
        await assertStartedByAdapter(host, started);
      },
    );
  },
);

// `accepted` is the kit's account of the foreign call it expected to be refused.
// Registration never reaches Temporal. Dispatch must get there and run.
for (const { fault, step, accepted, starts } of [
  {
    fault: 'registrationOwnership',
    step: 'foreign-registration-refused',
    accepted: /"outcome":"accepted"/,
    starts: 0,
  },
  {
    fault: 'dispatchPrincipal',
    step: 'foreign-principal-dispatch-refused',
    accepted: /^got \{"dispatched":true\}$/,
    starts: 1,
  },
] as const)
  test(
    `without the ${fault} check, cross-principal-refusal fails`,
    { timeout: 300_000 },
    async () => {
      await using host = await startHost();
      const started: Started[] = [];
      const [result, ...others] = await run(host, started, { [fault]: true }, [
        'cross-principal-refusal',
      ]);
      assert.equal(others.length, 0);
      assert.ok(result && !result.passed);
      assert.equal(result.step, step);
      assert.match(result.detail, accepted);
      assert.equal(started.length, starts);
      await assertStartedByAdapter(host, started);
    },
  );

const owner = 'owner-1';
const scope = 'workspace-1';
const reference = { scope, id: 'connection-1' };

/** An adapter for one installation, with its own queue and credential store. */
async function startInstallation(
  host: Host,
  installationId: string,
  {
    admitted,
    send,
  }: {
    /** What the receiver approved, by Workflow. */
    admitted: ReadonlyMap<string, CustomerActivityBinding>;
    send?: (request: {
      input: { amount: number };
      credential: string;
      idempotencyKey: string;
      signal: AbortSignal;
    }) => Promise<string>;
  },
) {
  const counts = { lookups: 0, calls: 0 };
  const credentials = new Map([[reference.id, `key-of-${installationId}`]]);
  const guard = createCustomerActivityGuard<string>({
    async verify({ workflowId }) {
      return { ok: true, binding: admitted.get(workflowId!)! };
    },
    async resolveConnection(request) {
      counts.lookups++;
      return credentials.get(request.reference.id);
    },
  });
  const sendEmail = (input: unknown) =>
    guard.dispatch({
      input,
      parseInput: (value) => ({
        amount: (value as { amount: number }).amount,
      }),
      async send(request) {
        counts.calls++;
        return send ? send(request) : 'sent';
      },
    });
  const connections: WorkerConnectionState[] = [
    { reference, revision: 1, status: 'available' },
  ];
  let adapter: TemporalWorkerAdapter | undefined;
  const enrollment = createInMemoryEnrollment({
    principal: owner,
    scope,
    approved: ['sendEmail'],
    connections,
    localPermission: () => adapter?.localPermission() ?? 'disabled',
  });
  const taskQueue = `activities-${installationId}`;
  adapter = createTemporalWorkerAdapter({
    connection: host.native,
    namespace,
    taskQueue,
    principal: owner,
    scope,
    installationId,
    bindingId: `binding-${installationId}`,
    workerId: `worker-${installationId}`,
    deployment: { name: 'conformance', buildId: 'build-1' },
    concurrency: 4,
    shutdownGraceTime: '10s',
    enrollment: enrollment.enrollment,
    resolveCapabilities: () => ({
      activities: { sendEmail },
      connections: [
        {
          kind: 'model',
          reference,
          summary: { label: 'Fixture', availability: 'available' },
        },
      ],
    }),
  });
  host.adapters.add(adapter);
  await adapter.startWorker();
  return { taskQueue, counts };
}

const bindingFor = (installationId: string): CustomerActivityBinding => ({
  namespace,
  activityName: 'sendEmail',
  principal: owner,
  scope,
  installationId,
  connection: { reference, revision: 1 },
});

test(
  'an operation bound to one installation is refused by another',
  { timeout: 180_000 },
  async () => {
    await using host = await startHost();
    const admitted = new Map<string, CustomerActivityBinding>();
    const first = await startInstallation(host, 'installation-1', { admitted });
    const second = await startInstallation(host, 'installation-2', {
      admitted,
    });
    async function operate(taskQueue: string) {
      const workflowId = `bound-${randomUUID()}`;
      admitted.set(workflowId, bindingFor('installation-1'));
      const handle = await host.schedule(
        taskQueue,
        { amount: 7 },
        { workflowId },
      );
      return handle.result();
    }

    await assert.rejects(operate(second.taskQueue), (error) => {
      assert.deepEqual(activityFailure(error), {
        type: 'CustomerActivityRefused',
        details: ['installation_changed'],
      });
      return true;
    });
    assert.deepEqual(first.counts, { lookups: 0, calls: 0 });
    assert.deepEqual(second.counts, { lookups: 0, calls: 0 });

    // The same binding is good on its own queue, so the refusal is the queue's.
    assert.equal(await operate(first.taskQueue), 'sent');
    assert.deepEqual(first.counts, { lookups: 1, calls: 1 });
    assert.deepEqual(second.counts, { lookups: 0, calls: 0 });
  },
);

test(
  'a retry after a server restart sends nothing again',
  { timeout: 180_000 },
  async (context) => {
    // The provider records each POST, and holds its answer until released.
    const posts: string[] = [];
    const received = Promise.withResolvers<void>();
    const answer = Promise.withResolvers<void>();
    const provider = createServer((request, response) => {
      assert.equal(request.method, 'POST');
      posts.push(String(request.headers['idempotency-key']));
      received.resolve();
      void answer.promise.then(() => response.end('receipt-1'));
    });
    provider.listen(0, '127.0.0.1');
    await once(provider, 'listening');
    const { port } = provider.address() as AddressInfo;
    context.after(() => {
      provider.closeAllConnections();
      provider.close();
    });

    await using host = await startHost();
    using store = openReceiptStore(join(host.directory, 'receipts.sqlite'));
    const send = createRecoverableSend<
      { amount: number },
      {
        apiKey: string;
        connection: CustomerActivityBinding['connection']['reference'] & {
          revision: number;
        };
      }
    >({
      store,
      scope,
      Rejection: CustomerProviderRejection,
      currentAttempt: currentWorkerAttempt,
      async send({ input, idempotencyKey, signal }) {
        const response = await fetch(`http://127.0.0.1:${port}/emails`, {
          method: 'POST',
          headers: { 'idempotency-key': idempotencyKey },
          body: JSON.stringify(input),
          signal,
        });
        return response.text();
      },
    });
    const admitted = new Map<string, CustomerActivityBinding>();
    const installation = await startInstallation(host, 'installation-1', {
      admitted,
      send: (request) =>
        send({
          ...request,
          credential: {
            apiKey: request.credential,
            connection: { ...reference, revision: 1 },
          },
        }),
    });
    const workflowId = `restart-${randomUUID()}`;
    admitted.set(workflowId, bindingFor('installation-1'));
    const handle = await host.schedule(
      installation.taskQueue,
      { amount: 7 },
      { attempts: 2, startToCloseTimeout: '10s', workflowId },
    );
    await received.promise;
    await host.stopServer();
    await host.restartServer();
    // The answer is still held, so the first attempt times out and a second runs.
    const outcome = await handle.result().then(
      (result) => ({ result }),
      (error: unknown) => ({ failed: activityFailure(error).type }),
    );
    // Let the late answer arrive, and wait for the first attempt to finish.
    answer.resolve();
    await Promise.all([...host.adapters].map((each) => each.stopWorker()));

    const [operationId] = posts;
    assert.deepEqual(posts, [operationId]);
    assert.equal(store.read(operationId!)?.state, 'uncertain');
    assert.deepEqual(outcome, { failed: 'CustomerProviderOutcomeUnknown' });
    const history = await handle.fetchHistory();
    assert.deepEqual(
      history.events?.flatMap(
        (event) => event.activityTaskStartedEventAttributes?.attempt ?? [],
      ),
      [2],
    );
  },
);

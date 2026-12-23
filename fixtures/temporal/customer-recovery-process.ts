import { setTimeout } from 'node:timers/promises';
import { Context } from '@temporalio/activity';
import { DefaultLogger, NativeConnection, Runtime } from '@temporalio/worker';
import {
  createCustomerActivityGuard,
  createTemporalWorkerAdapter,
  CustomerProviderRejection,
  currentWorkerAttempt,
  type TemporalWorkerAdapter,
} from 'sempiternal-web/server/worker';
import {
  createRecoverableSend,
  openReceiptStore,
} from '../../documentation/examples/native-model-activity/recovery.ts';
import { createInMemoryEnrollment } from './customer-worker-enrollment.ts';

/**
 * A Worker process for the recovery test, which can kill it at a fault point.
 * In `claim` mode it only claims operations, to race another process.
 */
export type RecoveryProcessOptions = {
  address: string;
  namespace: string;
  taskQueue: string;
  storePath: string;
  providerUrl: string;
  /** Where to stop, report `holding` and wait. */
  hold?: 'before-claim' | 'before-request' | 'after-receipt';
  lookup?: boolean;
  /** The first attempt sends no Activity heartbeat, so it times out alive. */
  silentFirstAttempt?: boolean;
  connectionRevoked?: boolean;
  claim?: readonly string[];
};

/** What the process reports to the test. */
export type RecoveryProcessMessage =
  | { type: 'ready' | 'holding' | 'draining' | 'claiming' }
  | { type: 'attempt'; operationId: string; workflowId: string }
  | { type: 'settled'; attemptNumber: number }
  | { type: 'claimed'; statuses: string[] };

const options = JSON.parse(process.argv[2] ?? '') as RecoveryProcessOptions;
const apiKey = process.env.FIXTURE_PROVIDER_KEY;
if (!apiKey || !process.send) throw new Error('Expected a parent test process');
const report = (message: RecoveryProcessMessage) => process.send!(message);
const command = (name: string) =>
  new Promise<void>((resolve) => {
    process.on('message', (message) => {
      if (message === name) resolve();
    });
  });
// The test requires this line before it searches the output for secrets.
process.stdout.write('customer-recovery-process started\n');

const reference = { scope: 'workspace-1', id: 'connection-1' };

async function claimOnly(operations: readonly string[]) {
  using store = openReceiptStore(options.storePath);
  const go = command('go');
  report({ type: 'ready' });
  await go;
  // Flushed before `claim`, which blocks the process while the file is locked.
  await new Promise((resolve) =>
    process.send!({ type: 'claiming' }, undefined, undefined, resolve),
  );
  report({
    type: 'claimed',
    statuses: operations.map(
      (operationId) =>
        store.claim(
          {
            operationId,
            namespace: options.namespace,
            scope: 'workspace-1',
            activityName: 'charge',
            connection: { ...reference, revision: 1 },
            inputDigest: 'digest',
          },
          `process-${process.pid}`,
          1,
        ).status,
    ),
  });
}

/** Never settles. The heartbeat timer keeps the process alive until the kill. */
async function holdUntilKilled(): Promise<never> {
  report({ type: 'holding' });
  for (;;) await setTimeout(60_000);
}

async function provider(
  path: string,
  init: RequestInit & { headers: Record<string, string> },
) {
  const response = await fetch(`${options.providerUrl}${path}`, init);
  const body = (await response.json()) as { receipt?: string };
  return { status: response.status, receipt: body.receipt };
}

async function serve() {
  Runtime.install({
    logger: new DefaultLogger('WARN', ({ level, message, meta }) => {
      process.stderr.write(`${level} ${message} ${JSON.stringify(meta)}\n`);
    }),
  });
  using store = openReceiptStore(options.storePath);
  const release = Promise.withResolvers<void>();
  const stop = command('stop');
  let adapter: TemporalWorkerAdapter | undefined;
  const receiver = createInMemoryEnrollment({
    principal: 'owner-1',
    scope: 'workspace-1',
    approved: ['charge'],
    connections: [
      {
        reference,
        revision: 1,
        status: options.connectionRevoked ? 'revoked' : 'available',
      },
    ],
    localPermission: () => adapter?.localPermission() ?? 'disabled',
  });
  process.on('message', (message) => {
    if (message === 'release') release.resolve();
    // In one tick, so no heartbeat can renew the registration in between.
    if (message === 'expire') {
      receiver.expire();
      release.resolve();
    }
    // In one tick, so the grant cannot stop the Worker before the retry runs.
    if (message === 'revoke') {
      receiver.revoke();
      release.resolve();
    }
  });

  type Credential = {
    apiKey: string;
    connection: { scope: string; id: string; revision: number };
  };
  const guard = createCustomerActivityGuard<Credential>({
    async verify() {
      return {
        ok: true,
        binding: {
          namespace: options.namespace,
          activityName: 'charge',
          principal: 'owner-1',
          scope: 'workspace-1',
          installationId: 'installation-1',
          connection: { reference, revision: 1 },
        },
      };
    },
    async resolveConnection({ revision }) {
      if (options.hold === 'before-claim') {
        report({ type: 'holding' });
        await release.promise;
      }
      return { apiKey: apiKey!, connection: { ...reference, revision } };
    },
  });

  type Input = { amount: number; note: string };
  const send = createRecoverableSend<Input, Credential>({
    store,
    scope: 'workspace-1',
    Rejection: CustomerProviderRejection,
    currentAttempt: currentWorkerAttempt,
    async send({ input, credential, idempotencyKey, signal }) {
      if (options.hold === 'before-request') await holdUntilKilled();
      const answer = await provider('/charges', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${credential.apiKey}`,
          'idempotency-key': idempotencyKey,
        },
        body: JSON.stringify(input),
        signal,
      });
      if (answer.status === 429)
        throw new CustomerProviderRejection({ retryable: true });
      if (!answer.receipt) throw new Error('The provider gave no receipt');
      return answer.receipt;
    },
    ...(options.lookup && {
      async lookup({ credential, idempotencyKey, signal }) {
        const answer = await provider(`/charges/${idempotencyKey}`, {
          headers: { authorization: `Bearer ${credential.apiKey}` },
          signal,
        });
        return answer.receipt;
      },
    }),
  });

  function parseInput(value: unknown): Input {
    const { amount, note, ...extra } = value as Record<string, unknown>;
    if (
      typeof amount !== 'number' ||
      typeof note !== 'string' ||
      Object.keys(extra).length
    )
      throw new Error('unexpected input');
    return { amount, note };
  }

  async function charge(input: unknown) {
    const activity = Context.current();
    const attempt = currentWorkerAttempt()!;
    const { attemptNumber } = attempt;
    report({
      type: 'attempt',
      operationId: attempt.operationId,
      workflowId: attempt.workflowId!,
    });
    const beating =
      options.silentFirstAttempt && attemptNumber === 1
        ? undefined
        : setInterval(() => activity.heartbeat(), 200);
    try {
      return await guard.dispatch({
        input,
        parseInput,
        async send(request) {
          const receipt = await send(request);
          if (options.hold === 'after-receipt') await holdUntilKilled();
          return receipt;
        },
      });
    } finally {
      clearInterval(beating);
      report({ type: 'settled', attemptNumber });
    }
  }

  const connection = await NativeConnection.connect({
    address: options.address,
  });
  try {
    adapter = createTemporalWorkerAdapter({
      connection,
      namespace: options.namespace,
      taskQueue: options.taskQueue,
      principal: 'owner-1',
      scope: 'workspace-1',
      installationId: 'installation-1',
      bindingId: 'binding-1',
      workerId: `customer-recovery-${process.pid}`,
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
    await adapter.startWorker();
    report({ type: 'ready' });
    await stop;
    const stopped = adapter.stopWorker();
    report({ type: 'draining' });
    await stopped;
  } finally {
    await connection.close();
  }
}

await (options.claim ? claimOnly(options.claim) : serve());
process.disconnect?.();

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { inspect } from 'node:util';
import {
  Client as GrpcClient,
  credentials,
  Server,
  ServerCredentials,
  status,
  type sendUnaryData,
  type ServerUnaryCall,
} from '@grpc/grpc-js';
import { ApplicationFailure } from '@temporalio/common';
import proto from '@temporalio/proto';
import {
  bundleWorkflowCode,
  DefaultLogger,
  NativeConnection,
  Runtime,
  Worker,
} from '@temporalio/worker';
import {
  connectTemporal,
  createCustomerOperationRouter,
  createOperationExecutor,
  createWorkflowOperations,
  type CustomerOperationBinding,
  type CustomerOperationReceipt,
  type CustomerOperationRegistration,
  type CustomerOperationRequest,
  type CustomerOperationStart,
} from 'sempiternal-web/server';
import { startTemporalServer, until } from './environment.ts';

const namespace = 'default';
const otherNamespace = 'other';
const workflowQueue = 'routing-workflows';
const canary = 'canary-argument-4c1e';
const bindingCanary = 'canary-grant-9d27';
const { EventType, TimeoutType } = proto.temporal.api.enums.v1;

Runtime.install({ logger: new DefaultLogger('ERROR', () => {}) });

/**
 * Forwards the router's RPCs, counts them, and can withhold one start response
 * after the server has accepted the start.
 */
async function startProxy(address: string) {
  const upstream = new GrpcClient(address, credentials.createInsecure());
  const server = new Server();
  const calls: string[] = [];
  const withheld: string[] = [];
  let withhold = false;
  const bytes = (value: Buffer) => value;
  const methods = Object.fromEntries(
    [
      'GetSystemInfo',
      'StartWorkflowExecution',
      'DescribeWorkflowExecution',
      'GetWorkflowExecutionHistory',
      'RequestCancelWorkflowExecution',
    ].map((method) => [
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
    methods,
    Object.fromEntries(
      Object.entries(methods).map(([method, { path }]) => [
        method,
        (
          call: ServerUnaryCall<Buffer, Buffer>,
          callback: sendUnaryData<Buffer>,
        ) => {
          calls.push(method);
          upstream.makeUnaryRequest<Buffer, Buffer>(
            path,
            bytes,
            bytes,
            call.request,
            { deadline: call.getDeadline() },
            (error, response) => {
              if (error || !response) return callback(error);
              if (!withhold || method !== 'StartWorkflowExecution')
                return callback(null, response);
              withhold = false;
              withheld.push(
                proto.temporal.api.workflowservice.v1.StartWorkflowExecutionResponse.decode(
                  response,
                ).runId,
              );
              callback({
                code: status.UNKNOWN,
                message: 'The fixture withheld the accepted response',
              });
            },
          );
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
    calls,
    withheld,
    withholdNextStart() {
      withhold = true;
    },
    close() {
      server.forceShutdown();
      upstream.close();
    },
  };
}

const registration = (
  operation: string,
  changes: Partial<CustomerOperationRegistration> = {},
): CustomerOperationRegistration => ({
  operation,
  version: 1,
  namespace,
  workflowType: 'customerOperationWorkflow',
  activityName: 'charge',
  workflowTaskQueue: workflowQueue,
  activityTaskQueue: 'customer-a',
  scheduleToStartTimeout: 60_000,
  scheduleToCloseTimeout: 120_000,
  executionTimeout: 180_000,
  ...changes,
});

const binding: CustomerOperationBinding = {
  principal: 'owner-1',
  scope: 'workspace-1',
  installationId: 'installation-1',
  providerConnection: {
    reference: { scope: 'workspace-1', id: 'connection-1' },
    revision: 3,
  },
  billingIntent: 'subscription',
  grantRevision: bindingCanary,
};

test(
  'registered operations reach only their own Worker and keep their Run',
  { timeout: 180_000 },
  async () => {
    await using server = await startTemporalServer([namespace, otherNamespace]);
    const native = await NativeConnection.connect({ address: server.address });
    const direct = await connectTemporal({ address: server.address });
    const proxy = await startProxy(server.address);
    const routed = await connectTemporal({ address: proxy.address });
    const executor = createOperationExecutor(
      createWorkflowOperations(
        {
          workflowService: routed.client.workflowService,
          connection: routed.connection,
        },
        { identity: 'customer-router' },
      ),
    );
    const router = createCustomerOperationRouter({
      executor,
      registrations: [
        registration('charge'),
        registration('charge', { version: 2 }),
        registration('charge-b', { activityTaskQueue: 'customer-b' }),
        registration('charge-offline', { scheduleToStartTimeout: 5_000 }),
        registration('charge-retried', {
          activityTaskQueue: 'customer-once',
          scheduleToStartTimeout: 10_000,
        }),
        registration('continued', {
          workflowType: 'continuedOperationWorkflow',
        }),
      ],
    });
    const context = {
      principal: 'host-1',
      scope: { connectionId: 'local', authorizationKey: 'session-1' },
      authorize: () => 'allowed' as const,
    };
    const calls = { a: [] as unknown[], b: [] as unknown[] };
    const hold = Promise.withResolvers<void>();
    const startWorker = async (
      taskQueue: string,
      charge: (input: { amount: number; hold?: boolean }) => Promise<string>,
    ) => {
      const worker = await Worker.create({
        connection: native,
        namespace,
        taskQueue,
        activities: { charge },
      });
      const running = worker.run();
      return async () => {
        worker.shutdown();
        await running;
      };
    };
    const startA = () =>
      startWorker('customer-a', async (input) => {
        calls.a.push(input);
        if (input.hold) await hold.promise;
        return 'charged-a';
      });

    const request = (
      operation: string,
      changes: Partial<CustomerOperationRequest> = {},
    ): CustomerOperationRequest => ({
      operation,
      version: 1,
      namespace,
      key: randomUUID(),
      arguments: [{ amount: 5, note: canary }],
      ...changes,
    });
    const receiptOf = (result: CustomerOperationStart) => {
      assert.equal(result.status, 'started', inspect(result));
      return (result as { receipt: CustomerOperationReceipt }).receipt;
    };
    const start = async (value: CustomerOperationRequest, bound = binding) =>
      receiptOf(await router.start(value, bound, context));
    const count = (method: string) =>
      proxy.calls.filter((called) => called === method).length;
    const events = async (
      workflowId: string,
      runId: string,
      space = namespace,
    ) =>
      (
        await direct.client.workflowService.getWorkflowExecutionHistory({
          namespace: space,
          execution: { workflowId, runId },
        })
      ).history!.events!;
    const eventTypes = async (
      workflowId: string,
      runId: string,
      space?: string,
    ) =>
      (await events(workflowId, runId, space)).map((event) => event.eventType);
    const cancelRequested =
      EventType.EVENT_TYPE_WORKFLOW_EXECUTION_CANCEL_REQUESTED;
    const completed = (value: string) => ({
      status: 'completed',
      result: [
        {
          metadata: {
            encoding: Buffer.from('json/plain').toString('base64'),
          },
          data: Buffer.from(JSON.stringify(value)).toString('base64'),
        },
      ],
    });
    const latestRun = async (workflowId: string) =>
      (
        await direct.client.workflowService.describeWorkflowExecution({
          namespace,
          execution: { workflowId },
        })
      ).workflowExecutionInfo!.execution!.runId;

    const workflows = await Worker.create({
      connection: native,
      namespace,
      taskQueue: workflowQueue,
      workflowBundle: await bundleWorkflowCode({
        workflowsPath: fileURLToPath(
          new URL('./customer-routing-workflow.ts', import.meta.url),
        ),
        logger: Runtime.instance().logger,
      }),
    });
    let stopA: (() => Promise<void>) | undefined;
    let stopB: (() => Promise<void>) | undefined;
    try {
      await workflows.runUntil(async () => {
        stopA = await startA();
        stopB = await startWorker('customer-b', async (input) => {
          calls.b.push(input);
          return 'charged-b';
        });

        // AC1: A's operation reaches A alone.
        const first = request('charge');
        const workflowId = router.workflowId(first, binding);
        const receipt = await start(first);
        assert.equal(receipt.workflowId, workflowId);
        assert.deepEqual(
          await router.wait(receipt, context),
          completed('charged-a'),
        );
        assert.deepEqual([calls.a.length, calls.b.length], [1, 0]);
        // B is polling its own queue, so its zero above means something.
        assert.deepEqual(
          await router.wait(await start(request('charge-b')), context),
          completed('charged-b'),
        );
        assert.deepEqual([calls.a.length, calls.b.length], [1, 1]);

        const starts = count('StartWorkflowExecution');
        for (const unknown of [
          { ...first, namespace: otherNamespace },
          { ...first, operation: 'refund' },
          { ...first, version: 9 },
          { ...first, activityTaskQueue: 'customer-b' },
        ])
          await assert.rejects(
            router.start(unknown, binding, context),
            (error) => !inspect(error).includes(canary),
          );
        assert.equal(count('StartWorkflowExecution'), starts);

        for (const [changed, bound] of [
          [{ ...first, arguments: [{ amount: 6, note: canary }] }, binding],
          [first, { ...binding, grantRevision: 'grant-2' }],
          [{ ...first, version: 2 }, binding],
        ] as const) {
          const result = await router.start(changed, bound, context);
          assert.deepEqual(result, { status: 'conflict' });
        }
        assert.equal(await latestRun(receipt.workflowId), receipt.runId);
        assert.equal(calls.a.length, 1);

        // AC2: identical starts, at once and after the Run closed, are one Run.
        const repeated = request('charge');
        const [one, two] = await Promise.all([
          start(repeated),
          start(repeated),
        ]);
        assert.deepEqual(one, two);
        await router.wait(one, context);
        assert.deepEqual(await start(repeated), one);
        assert.equal(await latestRun(one.workflowId), one.runId);
        assert.equal(calls.a.length, 2);

        const describes = count('DescribeWorkflowExecution');
        proxy.withholdNextStart();
        const lost = await start(request('charge'));
        assert.deepEqual(proxy.withheld, [lost.runId]);
        assert.equal(count('DescribeWorkflowExecution'), describes + 1);
        await router.wait(lost, context);
        assert.equal(calls.a.length, 3);

        // Cancelling a running Run reaches that Run.
        const held = await start(
          request('charge', { arguments: [{ amount: 1, hold: true }] }),
        );
        await until(
          'the held attempt',
          async () => calls.a.length,
          (length) => length === 4,
        );
        assert.deepEqual(await router.cancel(held, context), {
          status: 'requested',
        });
        assert.deepEqual(await router.wait(held, context), {
          status: 'canceled',
        });
        assert.ok(
          (await eventTypes(held.workflowId, held.runId)).includes(
            cancelRequested,
          ),
        );
        hold.resolve();

        // Cancelling a closed Run reaches neither a later Run nor a namesake.
        const namesake = {
          workflowId: receipt.workflowId,
          workflowType: { name: 'customerOperationWorkflow' },
          taskQueue: { name: 'nobody-polls' },
        };
        const [successor, elsewhere] = await Promise.all(
          [namespace, otherNamespace].map(
            async (space) =>
              (
                await direct.client.workflowService.startWorkflowExecution({
                  ...namesake,
                  namespace: space,
                  requestId: randomUUID(),
                })
              ).runId!,
          ),
        );
        assert.notEqual(successor, receipt.runId);
        assert.deepEqual(await router.cancel(receipt, context), {
          status: 'requested',
        });
        for (const [runId, space] of [
          [successor!, namespace],
          [elsewhere!, otherNamespace],
        ] as const)
          assert.ok(
            !(await eventTypes(receipt.workflowId, runId, space)).includes(
              cancelRequested,
            ),
          );
        assert.deepEqual(
          await router.wait(receipt, context),
          completed('charged-a'),
        );
        // Something else now holds the ID, so the first Run cannot be named.
        assert.deepEqual(await router.start(first, binding, context), {
          status: 'unresolved',
        });

        // A Workflow that moved to a later Run settles nothing.
        const moving = request('continued');
        const moved = await start(moving);
        assert.deepEqual(await router.wait(moved, context), {
          status: 'unresolved',
        });
        assert.deepEqual(await router.start(moving, binding, context), {
          status: 'unresolved',
        });

        // AC3: with A stopped the operation is unavailable, and stays so.
        await stopA!();
        stopA = undefined;
        const before = calls.a.length;
        const offline = request('charge-offline');
        const unclaimed = await start(offline);
        assert.deepEqual(
          await router.wait(unclaimed, context, { timeoutMs: 500 }),
          { status: 'pending' },
        );
        const unavailable = await router.wait(unclaimed, context);
        assert.deepEqual(unavailable, { status: 'unavailable' });
        const history = await events(unclaimed.workflowId, unclaimed.runId);
        const scheduled = history.find(
          (event) => event.activityTaskScheduledEventAttributes,
        )!.activityTaskScheduledEventAttributes!;
        assert.equal(Number(scheduled.scheduleToStartTimeout!.seconds), 5);
        assert.equal(
          history.find((event) => event.activityTaskTimedOutEventAttributes)!
            .activityTaskTimedOutEventAttributes!.failure!.timeoutFailureInfo!
            .timeoutType,
          TimeoutType.TIMEOUT_TYPE_SCHEDULE_TO_START,
        );
        assert.equal(calls.b.length, 1);
        stopA = await startA();
        await router.wait(await start(request('charge')), context);
        assert.equal(calls.a.length, before + 1);
        assert.equal(calls.b.length, 1);
        assert.deepEqual(await router.wait(unclaimed, context), {
          status: 'unavailable',
        });

        // A retry nobody claims is `unavailable` too, though an attempt ran.
        let attempts = 0;
        const stopOnce = await startWorker('customer-once', async () => {
          attempts++;
          throw ApplicationFailure.create({
            message: canary,
            nextRetryDelay: '5s',
          });
        });
        await until(
          'the one-attempt poller',
          async () =>
            (
              await direct.client.workflowService.describeTaskQueue({
                namespace,
                taskQueue: { name: 'customer-once' },
                taskQueueType:
                  proto.temporal.api.enums.v1.TaskQueueType
                    .TASK_QUEUE_TYPE_ACTIVITY,
              })
            ).pollers?.length ?? 0,
          (pollers) => pollers > 0,
        );
        const retried = await start(request('charge-retried'));
        await until(
          'the claimed attempt',
          async () => attempts,
          (seen) => seen > 0,
        );
        await stopOnce();
        const lapsed = await router.wait(retried, context);
        assert.deepEqual(lapsed, { status: 'unavailable' });
        assert.equal(attempts, 1);

        // The receipt has these fields only, and the canaries stayed out.
        assert.deepEqual(Object.keys(unclaimed).sort(), [
          'namespace',
          'operation',
          'requestId',
          'runId',
          'version',
          'workflowId',
        ]);
        const said = inspect([unclaimed, unavailable, lapsed], { depth: 9 });
        assert.ok(!said.includes(canary) && !said.includes(bindingCanary));
        const [opening] = await events(unclaimed.workflowId, unclaimed.runId);
        const input = Buffer.from(
          opening!.workflowExecutionStartedEventAttributes!.input!.payloads![0]!
            .data!,
        ).toString('utf8');
        assert.ok(input.includes(canary));
        assert.ok(!input.includes(bindingCanary));
        assert.ok(!input.includes(binding.principal));

        console.log(
          JSON.stringify({
            queues: ['customer-a', 'customer-b'],
            invocations: { a: calls.a.length, b: calls.b.length },
            receipt: { workflowId: receipt.workflowId, runId: receipt.runId },
            lostResponse: { runId: lost.runId },
            offline: {
              workflowId: unclaimed.workflowId,
              runId: unclaimed.runId,
              status: unavailable.status,
            },
          }),
        );
      });
    } finally {
      hold.resolve();
      await stopA?.();
      await stopB?.();
      await routed.close();
      await direct.close();
      proxy.close();
      await native.close();
    }
  },
);

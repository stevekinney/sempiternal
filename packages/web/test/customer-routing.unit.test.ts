import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspect } from 'node:util';
import { TemporalOperationError } from '../src/protocol.js';
import type { RequestContext } from '../src/server/authorization.js';
import {
  createOperationExecutor,
  type OperationExecutor,
} from '../src/server/execute.js';
import { createWorkflowOperations } from '../src/server/workflow.js';
import {
  createCustomerOperationRouter,
  type CustomerOperationBinding,
  type CustomerOperationReceipt,
  type CustomerOperationRegistration,
  type CustomerOperationRequest,
} from '../src/server/customer-routing.js';

const canary = 'canary-input-61d0';
const scope = { connectionId: 'connection-1', authorizationKey: 'session-1' };
const context = {
  principal: 'host-1',
  scope,
  authorize: () => 'allowed' as const,
};
const runId = '01a2a39d-f206-7664-ab82-45c46df81a1b';
const laterRunId = '01a2a39d-f206-7664-ab82-45c46df81a1c';
const registration: CustomerOperationRegistration = {
  operation: 'charge',
  version: 1,
  namespace: 'default',
  workflowType: 'customerOperationWorkflow',
  activityName: 'charge',
  workflowTaskQueue: 'routing-workflows',
  activityTaskQueue: 'customer-a',
  scheduleToStartTimeout: 1_000,
  scheduleToCloseTimeout: 60_000,
  executionTimeout: 120_000,
};
const binding: CustomerOperationBinding = {
  principal: 'owner-1',
  scope: 'workspace-1',
  installationId: 'installation-1',
  providerConnection: {
    reference: { scope: 'workspace-1', id: 'connection-1' },
    revision: 3,
  },
  billingIntent: 'subscription',
  grantRevision: 'grant-1',
};
const request: CustomerOperationRequest = {
  operation: 'charge',
  version: 1,
  namespace: 'default',
  key: '6f1c0a52-9a8e-4f57-8c38-0d0f3b6f2a11',
  arguments: [{ amount: 5, note: canary }],
};

/** A request identity this router could have made for other input. */
const otherRequestId = `customer-operation-request-${'0'.repeat(64)}`;

type Call = { id: string; input: any };
type Answer = { ok: unknown } | { error: string; grpcCode?: number };

const started = {
  ok: { execution: { runId }, firstExecutionRunId: runId },
};
const described = (
  requestId: string,
  run = runId,
  firstRunId = runId,
): Answer => ({
  ok: {
    execution: { runId: run },
    observation: {
      workflowExecutionInfo: { firstRunId },
      workflowExtendedInfo: {
        requestIdInfos: { [requestId]: { eventType: 1, eventId: '1' } },
      },
    },
  },
});

/** An executor that records every call and answers in order. */
function fake(...answers: (Answer | ((call: Call) => Answer))[]) {
  const calls: Call[] = [];
  const executor: OperationExecutor = {
    descriptor: () => undefined,
    async execute(id, input) {
      const call = { id, input: input as any };
      calls.push(call);
      const next = answers.shift();
      assert.ok(next, `unexpected ${id}`);
      const answer = typeof next === 'function' ? next(call) : next;
      return 'ok' in answer
        ? { version: 1, ok: true, data: answer.ok }
        : {
            version: 1,
            ok: false,
            error: {
              code: answer.error as 'CONFLICT',
              operationId: id,
              message: 'Fixed executor text.',
              grpcCode: answer.grpcCode,
              retry: 'do-not-retry',
              outcome: 'unknown',
            },
          };
    },
  };
  return { calls, executor };
}

const router = (
  executor: OperationExecutor,
  registrations: readonly CustomerOperationRegistration[] = [
    registration,
    { ...registration, version: 2 },
  ],
) => createCustomerOperationRouter({ registrations, executor });

async function startedReceipt() {
  const { calls, executor } = fake(started);
  const result = await router(executor).start(request, binding, context);
  assert.equal(result.status, 'started');
  return {
    calls,
    receipt: (result as { receipt: CustomerOperationReceipt }).receipt,
  };
}

test('a start sends only registered routing and returns a receipt', async () => {
  const { calls, receipt } = await startedReceipt();
  assert.equal(calls.length, 1);
  const [{ id, input }] = calls as [Call];
  assert.equal(id, 'workflow.start');
  assert.equal(input.namespace, 'default');
  assert.equal(input.taskQueue, 'routing-workflows');
  assert.equal(input.workflowType, 'customerOperationWorkflow');
  assert.equal(input.conflictPolicy, 'fail');
  assert.equal(input.reusePolicy, 'reject-duplicate');
  assert.deepEqual(input.executionTimeout, { seconds: '120', nanos: 0 });
  // The binding never enters Workflow input.
  assert.deepEqual(input.arguments, {
    encoding: 'application',
    values: [
      {
        activityName: 'charge',
        activityTaskQueue: 'customer-a',
        scheduleToStartTimeout: 1_000,
        scheduleToCloseTimeout: 60_000,
        arguments: request.arguments,
      },
    ],
  });
  assert.deepEqual(receipt, {
    operation: 'charge',
    version: 1,
    namespace: 'default',
    workflowId: input.workflowId,
    runId,
    requestId: input.requestId,
  });
  assert.ok(!inspect(receipt).includes(canary));
});

test('an unknown Namespace, operation, queue or version starts nothing', async () => {
  const { calls, executor } = fake();
  const routing = router(executor);
  for (const unknown of [
    { ...request, namespace: 'other' },
    { ...request, operation: 'refund' },
    { ...request, version: 3 },
    { ...request, activityTaskQueue: 'customer-b' },
    { ...request, taskQueue: canary },
    { ...request, key: 'not-a-uuid' },
    { ...request, arguments: [new Date()] },
  ])
    await assert.rejects(
      routing.start(unknown as CustomerOperationRequest, binding, context),
      (error) => {
        assert.ok(error instanceof TemporalOperationError);
        assert.equal(error.detail.code, 'INVALID_INPUT');
        assert.equal(error.detail.outcome, 'not-dispatched');
        assert.ok(!inspect(error).includes(canary));
        return true;
      },
    );
  await assert.rejects(
    routing.start(
      request,
      { ...binding, apiKey: canary } as CustomerOperationBinding,
      context,
    ),
    TemporalOperationError,
  );
  assert.equal(calls.length, 0);
});

test('identity follows the key, and the request identity follows what it binds', async () => {
  const identity = async (
    changes: Partial<CustomerOperationRequest> = {},
    bound: Partial<CustomerOperationBinding> = {},
  ) => {
    const { calls, executor } = fake(started);
    await router(executor).start(
      { ...request, ...changes },
      { ...binding, ...bound },
      context,
    );
    const { workflowId, requestId } = calls[0]!.input;
    return { workflowId, requestId };
  };
  const first = await identity();
  assert.deepEqual(await identity(), first);
  // Neither the order of keys nor the case of a UUID is a change.
  assert.deepEqual(
    await identity({
      arguments: [{ note: canary, amount: 5 }],
      key: request.key.toUpperCase(),
    }),
    first,
  );
  for (const changed of [
    await identity({ arguments: [{ amount: 6, note: canary }] }),
    await identity({ version: 2 }),
    await identity({}, { principal: 'owner-2' }),
    await identity({}, { installationId: 'installation-2' }),
    await identity({}, { grantRevision: 'grant-2' }),
    await identity({}, { billingIntent: undefined }),
    await identity(
      {},
      {
        providerConnection: { ...binding.providerConnection, revision: 4 },
      },
    ),
  ]) {
    assert.equal(changed.workflowId, first.workflowId);
    assert.notEqual(changed.requestId, first.requestId);
  }
  for (const other of [
    await identity({ key: '7f1c0a52-9a8e-4f57-8c38-0d0f3b6f2a11' }),
    await identity({}, { scope: 'workspace-2' }),
  ])
    assert.notEqual(other.workflowId, first.workflowId);
});

test('an existing or uncertain start is settled by the request identity', async () => {
  const lost: Answer = { error: 'UNKNOWN_OUTCOME', grpcCode: 2 };
  const taken: Answer = { error: 'CONFLICT', grpcCode: 6 };
  for (const [first, then, status] of [
    [taken, 'ours', 'started'],
    [lost, 'ours', 'started'],
    [taken, described(otherRequestId), 'conflict'],
    [lost, described(otherRequestId), 'conflict'],
    // Something other than the router started the Run that holds the ID.
    [taken, described('6b0d5c0e-outside'), 'unresolved'],
    [lost, described('6b0d5c0e-outside'), 'unresolved'],
    [taken, 'later', 'unresolved'],
    [lost, { error: 'NOT_FOUND', grpcCode: 5 }, 'unresolved'],
    [taken, { error: 'FORBIDDEN' }, 'unresolved'],
  ] as const) {
    let requestId = '';
    const { calls, executor } = fake(
      (call) => {
        requestId = call.input.requestId;
        return first;
      },
      () =>
        then === 'ours'
          ? described(requestId)
          : then === 'later'
            ? described(otherRequestId, laterRunId)
            : then,
    );
    const result = await router(executor).start(request, binding, context);
    assert.equal(result.status, status);
    assert.equal(calls.length, 2);
    assert.equal(calls[1]!.id, 'workflow.describe');
    if (result.status === 'started') assert.equal(result.receipt.runId, runId);
  }
});

test('a start that moved to a later Run is unresolved, and other failures throw', async () => {
  const moved = fake({
    ok: {
      execution: { runId: laterRunId },
      firstExecutionRunId: runId,
    },
  });
  assert.deepEqual(
    await router(moved.executor).start(request, binding, context),
    { status: 'unresolved' },
  );
  for (const answer of [
    { error: 'FORBIDDEN' },
    { error: 'UNAVAILABLE', grpcCode: 8 },
    { error: 'CONFLICT', grpcCode: 9 },
  ]) {
    const { calls, executor } = fake(answer);
    await assert.rejects(
      router(executor).start(request, binding, context),
      TemporalOperationError,
    );
    assert.equal(calls.length, 1);
  }
});

test('the caller cannot change a request after handing it over', async () => {
  const mutable = structuredClone(request) as {
    arguments: { amount: number }[];
  } & CustomerOperationRequest;
  const { calls, executor } = fake({ error: 'CONFLICT', grpcCode: 6 }, () =>
    described(otherRequestId),
  );
  const pending = router(executor).start(mutable, binding, context);
  mutable.arguments[0]!.amount = 500;
  await pending;
  assert.equal(calls[0]!.input.arguments.values[0].arguments[0].amount, 5);
});

test('the Workflow ID is known before the start', async () => {
  const { calls, executor } = fake(started);
  const routing = router(executor);
  const workflowId = routing.workflowId(request, binding);
  assert.equal(calls.length, 0);
  const result = await routing.start(request, binding, context);
  assert.equal(result.status, 'started');
  assert.equal(calls[0]!.input.workflowId, workflowId);
  for (const unknown of [
    { ...request, operation: 'refund' },
    { ...request, key: canary },
  ])
    assert.throws(
      () => routing.workflowId(unknown, binding),
      (error) =>
        error instanceof TemporalOperationError &&
        !inspect(error).includes(canary),
    );
});

/**
 * The step the documentation asks a host to take before `start`: whether the
 * record read back under the Workflow ID allows the call.
 */
function admission(routing: ReturnType<typeof router>) {
  const records = new Map<string, string>();
  return (
    next: CustomerOperationRequest,
    approved: CustomerOperationBinding,
  ) => {
    const id = routing.workflowId(next, approved);
    const admitted = JSON.stringify([next.version, approved, next.arguments]);
    if (!records.has(id)) records.set(id, admitted);
    return records.get(id) === admitted;
  };
}

test('only the host record refuses a changed request when no Run exists', async () => {
  const changes: [CustomerOperationRequest, CustomerOperationBinding][] = [
    [request, { ...binding, grantRevision: 'grant-2' }],
    [{ ...request, version: 2 }, binding],
    [{ ...request, arguments: [{ amount: 500 }] }, binding],
  ];
  for (const [next, approved] of changes) {
    // The first request was recorded, and its start never made a Run.
    const { executor } = fake(started);
    const routing = router(executor);
    const admit = admission(routing);
    assert.equal(admit(request, binding), true);
    // The router stores nothing, so it starts whatever comes next.
    assert.equal(
      (await routing.start(next, approved, context)).status,
      'started',
    );
    assert.equal(admit(next, approved), false);
    assert.equal(admit(request, binding), true);
  }
});

/** The real executor and workflow operations, over a service that keeps one Run. */
function service() {
  let requestId: string | undefined;
  const sent: string[] = [];
  const executor = createOperationExecutor(
    createWorkflowOperations(
      {
        workflowService: {
          async startWorkflowExecution(input: { requestId: string }) {
            sent.push('start');
            requestId ??= input.requestId;
            return { runId, firstExecutionRunId: runId };
          },
          async describeWorkflowExecution(input: {
            execution: { workflowId: string };
          }) {
            sent.push('describe');
            return {
              workflowExecutionInfo: {
                execution: { ...input.execution, runId },
                type: { name: 'customerOperationWorkflow' },
                status: 1,
                firstRunId: runId,
              },
              workflowExtendedInfo: {
                requestIdInfos: {
                  [requestId!]: { eventType: 1, eventId: 1 },
                },
              },
            };
          },
          async requestCancelWorkflowExecution() {
            sent.push('cancel');
            return {};
          },
        } as never,
        connection: {
          withDeadline: (_: unknown, call: () => unknown) => call(),
          withAbortSignal: (_: unknown, call: () => unknown) => call(),
        } as never,
      },
      { identity: 'test' },
    ),
  );
  return { executor, sent };
}

/** A context whose nth authorization, the one after the RPC, is interfered with. */
function interrupted(nth: number, interfere: () => 'allowed' | 'forbidden') {
  let authorizations = 0;
  return {
    ...context,
    authorize: () => (++authorizations === nth ? interfere() : 'allowed'),
  } satisfies RequestContext;
}

test('a start Temporal accepted is never reported as not sent', async () => {
  const { executor, sent } = service();
  const routing = router(executor);
  const controller = new AbortController();
  const abandoned = await routing.start(
    request,
    binding,
    interrupted(2, () => (controller.abort(), 'allowed')),
    { signal: controller.signal },
  );
  // The same aborted signal cannot describe the Run, so nothing is claimed.
  assert.deepEqual(abandoned, { status: 'unresolved' });
  const repeated = await routing.start(request, binding, context);
  assert.equal(repeated.status, 'started');

  const withdrawn = await routing.start(
    request,
    binding,
    interrupted(2, () => 'forbidden'),
  );
  assert.deepEqual(withdrawn, repeated);
  assert.deepEqual(sent, ['start', 'start', 'start', 'describe']);
});

test('a cancellation Temporal accepted is never reported as not sent', async () => {
  const { receipt } = await startedReceipt();
  const { executor, sent } = service();
  const controller = new AbortController();
  assert.deepEqual(
    await router(executor).cancel(
      receipt,
      interrupted(2, () => (controller.abort(), 'allowed')),
      { signal: controller.signal },
    ),
    { status: 'unresolved' },
  );
  assert.deepEqual(sent, ['cancel']);
});

test('wait reports each way an exact Run can end', async () => {
  const { receipt } = await startedReceipt();
  const unclaimed = {
    info: {
      type: 'activity',
      attributes: { activityType: { name: 'charge' } },
    },
    cause: { info: { type: 'timeout', attributes: { timeoutType: 2 } } },
  };
  const failed = (failure: unknown) => ({
    ok: { status: 'failed', failure },
  });
  for (const [answer, expected] of [
    [
      { ok: { status: 'completed', result: [] } },
      { status: 'completed', result: [] },
    ],
    [failed(unclaimed), { status: 'unavailable' }],
    // Also when an earlier attempt ran and nobody claimed the retry.
    [
      failed({
        ...unclaimed,
        cause: { ...unclaimed.cause, cause: { info: { type: 'application' } } },
      }),
      { status: 'unavailable' },
    ],
    // Schedule-to-close is a different result.
    [
      failed({
        ...unclaimed,
        cause: { info: { type: 'timeout', attributes: { timeoutType: 3 } } },
      }),
      { status: 'failed' },
    ],
    // Another Activity of the Workflow says nothing about the registered one.
    [
      failed({
        ...unclaimed,
        info: {
          type: 'activity',
          attributes: { activityType: { name: 'audit' } },
        },
      }),
      { status: 'failed' },
    ],
    [failed({ message: canary }), { status: 'failed' }],
    [{ ok: { status: 'canceled' } }, { status: 'canceled' }],
    [{ ok: { status: 'terminated' } }, { status: 'terminated' }],
    [{ ok: { status: 'timed-out' } }, { status: 'timed-out' }],
    [{ ok: { status: 'continued-as-new' } }, { status: 'unresolved' }],
    [
      { ok: { status: 'failed', nextExecution: { runId: laterRunId } } },
      { status: 'unresolved' },
    ],
    [{ error: 'DEADLINE_EXCEEDED' }, { status: 'pending' }],
    [{ error: 'CANCELED' }, { status: 'pending' }],
    [{ error: 'NOT_FOUND', grpcCode: 5 }, { status: 'unresolved' }],
  ] as const) {
    const { calls, executor } = fake(answer);
    assert.deepEqual(
      await router(executor).wait(receipt, context),
      expected,
      JSON.stringify(answer),
    );
    assert.equal(calls[0]!.input.execution.runId, receipt.runId);
    assert.equal(calls[0]!.input.followRuns, false);
  }
  const { executor } = fake({ error: 'FORBIDDEN' });
  await assert.rejects(
    router(executor).wait(receipt, context),
    TemporalOperationError,
  );
});

test('cancel names the exact Run with a repeatable request identity', async () => {
  const { receipt } = await startedReceipt();
  for (const [answer, status] of [
    [{ ok: {} }, 'requested'],
    [{ error: 'UNKNOWN_OUTCOME', grpcCode: 14 }, 'unresolved'],
    [{ error: 'NOT_FOUND', grpcCode: 5 }, 'unresolved'],
  ] as const) {
    const { calls, executor } = fake(answer);
    assert.deepEqual(await router(executor).cancel(receipt, context), {
      status,
    });
    assert.deepEqual(calls, [
      {
        id: 'workflow.request-cancellation',
        input: {
          execution: {
            kind: 'workflow-execution',
            connectionId: 'connection-1',
            namespace: 'default',
            workflowId: receipt.workflowId,
            runId,
          },
          requestId: `${receipt.requestId}:cancel`,
        },
      },
    ]);
  }
});

test('wait and cancel refuse a receipt this router did not register', async () => {
  const { receipt } = await startedReceipt();
  const { calls, executor } = fake();
  const routing = router(executor);
  for (const unknown of [
    { ...receipt, namespace: 'other' },
    { ...receipt, operation: 'refund' },
    { ...receipt, version: 3 },
    { ...receipt, runId: undefined },
    { ...receipt, arguments: [canary] },
  ]) {
    for (const call of [routing.wait, routing.cancel])
      await assert.rejects(
        call(unknown as CustomerOperationReceipt, context),
        TemporalOperationError,
      );
  }
  assert.equal(calls.length, 0);
});

test('a registration set that cannot keep its promises is refused', () => {
  const { executor } = fake();
  for (const registrations of [
    [registration, registration],
    [registration, { ...registration, version: 2, namespace: 'other' }],
    [{ ...registration, scheduleToStartTimeout: 60_000 }],
    [{ ...registration, scheduleToCloseTimeout: 120_000 }],
    [{ ...registration, scheduleToStartTimeout: undefined }],
    [{ ...registration, executionTimeout: 0 }],
    [{ ...registration, apiKey: 'no' }],
  ])
    assert.throws(() =>
      router(executor, registrations as CustomerOperationRegistration[]),
    );
});

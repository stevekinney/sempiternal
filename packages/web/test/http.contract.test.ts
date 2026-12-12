import { waitForNetworkAbort } from './pending-network.js';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { setTimeout } from 'node:timers/promises';
import { createHttpTransport } from '../src/http.js';
import {
  capabilitySchema,
  protocolVersion,
  TemporalOperationError,
  workerOperations,
  workerPresence,
  workflowOperations,
} from '../src/index.js';
import {
  createHttpHandler,
  createOperationExecutor,
  createWorkflowOperations,
  installOperation,
  installWorkerDiagnosis,
} from '../src/server/index.js';
import type {
  RequestContext,
  TemporalConnection,
} from '../src/server/index.js';

const scope = { connectionId: 'local', authorizationKey: 'opaque-scope' };
const execution = {
  kind: 'workflow-execution' as const,
  connectionId: 'local',
  namespace: 'separate',
  workflowId: 'same-name',
  runId: 'b91ad70f-713d-4bee-ad3b-d2c746176f43',
};
const auth: RequestContext = {
  principal: 'operator',
  scope,
  authorize: () => 'allowed',
};
const origin = 'https://fixture.example';
const endpoint = `${origin}/operations`;

test('a rejected Query returns its recorded Workflow status as an error instead of empty success', async () => {
  const connection = {
    withAbortSignal: (_signal: AbortSignal, call: () => unknown) => call(),
    withDeadline: (_deadline: number, call: () => unknown) => call(),
  } as TemporalConnection['connection'];
  const workflowService = {
    queryWorkflow: async () => ({ queryRejected: { status: 2 } }),
  } as unknown as TemporalConnection['workflowService'];
  const executor = createOperationExecutor(
    createWorkflowOperations(
      { connection, workflowService },
      { identity: 'fixture' },
    ),
  );
  const handler = createHttpHandler({
    executor,
    origin,
    authenticate: () => auth,
  });
  const transport = createHttpTransport({
    endpoint,
    context: scope,
    fetch: (input, init) => handler(new Request(input, init)),
  });
  await assert.rejects(
    transport.execute(workflowOperations.query, {
      execution,
      name: 'probeState',
      arguments: { encoding: 'application', values: [] },
    }),
    (error: unknown) =>
      error instanceof TemporalOperationError &&
      error.detail.code === 'CONFLICT' &&
      error.detail.details?.status === 'completed' &&
      error.detail.details?.statusCode === 2,
  );
});

function setup(context: RequestContext = auth) {
  let dispatches = 0;
  const executor = createOperationExecutor([
    installOperation(workflowOperations.signal, async (_, context) => {
      context.markDispatched();
      dispatches++;
      return { outcome: 'accepted' as const, observation: {} };
    }),
    installOperation(
      workflowOperations.followHistory,
      async ({ execution }, context) => {
        await setTimeout(30_000, undefined, { signal: context.signal });
        return { execution, source: 'history' as const, entries: [] };
      },
    ),
  ]);
  const handler = createHttpHandler({
    executor,
    origin,
    authenticate: () => context,
  });
  const makeTransport = (fetch: typeof globalThis.fetch) =>
    createHttpTransport({
      endpoint,
      context: scope,
      fetch,
      headers: () => ({ origin }),
    });
  return {
    handler,
    executor,
    makeTransport,
    get dispatches() {
      return dispatches;
    },
    transport: makeTransport((input, init) =>
      handler(new Request(input, init)),
    ),
  };
}

const signal = {
  execution,
  requestId: 'request-id',
  name: 'finish',
  arguments: { encoding: 'application' as const, values: [null] },
};
const temporalError = (code: string, outcome?: string) => (error: unknown) =>
  error instanceof TemporalOperationError &&
  error.detail.code === code &&
  (!outcome || error.detail.outcome === outcome);

test('allowlist rejects unregistered operations, wrong authorization context, and cross-origin mutations', async () => {
  const fixture = setup();
  assert.equal(
    (
      await fixture.handler(
        new Request(endpoint, {
          method: 'POST',
          headers: {
            origin: 'https://other.example',
            'content-type': 'application/json',
          },
          body: JSON.stringify({
            operation: workflowOperations.signal.descriptor.id,
            version: 1,
            context: scope,
            input: signal,
          }),
        }),
      )
    ).status,
    403,
  );
  const unknown = await fixture.executor.execute(
    'WorkflowService.StartWorkflowExecution',
    signal,
    scope,
    auth,
  );
  assert.equal(unknown.ok, false);
  const stale = await fixture.executor.execute(
    workflowOperations.signal.descriptor.id,
    signal,
    { ...scope, authorizationKey: 'old' },
    auth,
  );
  assert.equal(stale.ok, false);
  if (!stale.ok) assert.equal(stale.error.code, 'UNAUTHENTICATED');
  assert.equal(fixture.dispatches, 0);
});

test('authorization runs before command dispatch and fails closed', async () => {
  const fixture = setup({ ...auth, authorize: () => 'forbidden' });
  await assert.rejects(
    fixture.transport.execute(workflowOperations.signal, signal),
    temporalError('FORBIDDEN', 'not-dispatched'),
  );
  assert.equal(fixture.dispatches, 0);
});

test('a lost reply after server dispatch preserves correlation and requires reconciliation', async () => {
  const fixture = setup();
  const dropped = fixture.makeTransport(async (input, init) => {
    const response = await fixture.handler(new Request(input, init));
    assert.equal(response.status, 200);
    throw new TypeError('connection reset');
  });
  await assert.rejects(
    dropped.execute(workflowOperations.signal, signal),
    (error: unknown) => {
      assert.ok(error instanceof TemporalOperationError);
      assert.equal(error.detail.code, 'UNKNOWN_OUTCOME');
      assert.equal(error.detail.outcome, 'unknown');
      assert.equal(error.detail.retry, 'reconcile-first');
      assert.deepEqual(error.detail.correlation, { requestId: 'request-id' });
      return true;
    },
  );
  assert.equal(fixture.dispatches, 1);
});

test('an idle observation ends upon authorization expiry or denied revalidation', async () => {
  let checks = 0;
  const denied = setup({
    ...auth,
    revalidateEveryMs: 10,
    authorize: () => (++checks === 1 ? 'allowed' : 'forbidden'),
  });
  await assert.rejects(
    denied.transport.execute(workflowOperations.followHistory, { execution }),
    temporalError('FORBIDDEN'),
  );
  const expired = setup({ ...auth, expiresAt: Date.now() + 20 });
  await assert.rejects(
    expired.transport.execute(workflowOperations.followHistory, { execution }),
    temporalError('UNAUTHENTICATED'),
  );
});

test('capability gates describe disabled, unsupported, forbidden, and unknown decisions', async () => {
  const states = {
    disabled: 'DISABLED',
    unsupported: 'UNSUPPORTED',
    forbidden: 'FORBIDDEN',
    unknown: 'CAPABILITY_UNKNOWN',
  } as const;
  for (const [state, code] of Object.entries(states)) {
    const parsed = capabilitySchema.parse({ state, reason: 'fixture policy' });
    const fixture = setup({ ...auth, capability: () => parsed });
    await assert.rejects(
      fixture.transport.execute(workflowOperations.signal, signal),
      temporalError(code, 'not-dispatched'),
    );
    assert.equal(fixture.dispatches, 0);
  }
  const enabled = setup({
    ...auth,
    capability: () => ({ state: 'supported', maturity: 'preview' }),
  });
  assert.equal(
    (await enabled.transport.execute(workflowOperations.signal, signal))
      .outcome,
    'accepted',
  );
  assert.equal(enabled.dispatches, 1);
});

test('a syntactically invalid response is distinct from an unavailable read endpoint', async () => {
  const fixture = setup();
  const malformed = fixture.makeTransport(async () => new Response('not JSON'));
  await assert.rejects(
    malformed.execute(workflowOperations.followHistory, { execution }),
    temporalError('INVALID_RESPONSE'),
  );
});

test('a History response with attributes from another event type rejects at the Fetch boundary', async () => {
  const transport = setup().makeTransport(async () =>
    Response.json({
      version: protocolVersion,
      ok: true,
      data: {
        execution,
        source: 'history',
        entries: [
          {
            eventId: '1',
            eventType: 1,
            type: 'workflow-execution-started',
            metadata: {},
            attributes: { scheduledEventId: '9' },
          },
        ],
      },
    }),
  );
  await assert.rejects(
    transport.execute(workflowOperations.history, { execution }),
    temporalError('INVALID_RESPONSE'),
  );
});

test("a Query nobody polls for reaches the client with the server's worker diagnosis", async () => {
  // A connection whose calls end only when the operation deadline aborts them, as Temporal's do
  // when no worker answers.
  const connection = {
    withAbortSignal: (signal: AbortSignal, call: () => Promise<unknown>) =>
      Promise.race([
        call(),
        waitForNetworkAbort(signal).catch(() => {
          throw Object.assign(new Error('CANCELLED'), { code: 1 });
        }),
      ]),
    withDeadline: (_deadline: number, call: () => unknown) => call(),
  } as unknown as TemporalConnection['connection'];
  const workflowService = {
    queryWorkflow: () => new Promise(() => undefined),
  } as unknown as TemporalConnection['workflowService'];
  const query = createWorkflowOperations(
    { connection, workflowService },
    { identity: 'fixture' },
  ).filter(({ descriptor }) => descriptor.id === 'workflow.query');
  const operations = installWorkerDiagnosis(
    [
      ...query,
      installOperation(workflowOperations.describe, async () => ({
        execution,
        status: 'running' as const,
        statusCode: 1,
        versioningOverride: { type: 'none' as const },
        observation: { executionConfig: { taskQueue: { name: 'orders' } } },
      })),
      installOperation(workerOperations.queueSection, async () => ({
        section: 'pollers' as const,
        pollers: [],
      })),
    ],
    (...arguments_) => executor.execute(...arguments_),
  );
  const executor = createOperationExecutor(operations, { timeoutMs: 400 });
  const handler = createHttpHandler({
    executor,
    origin,
    authenticate: () => auth,
  });
  const transport = createHttpTransport({
    endpoint,
    context: scope,
    fetch: (input, init) => handler(new Request(input, init)),
  });
  await assert.rejects(
    transport.execute(workflowOperations.query, {
      execution,
      name: 'status',
      arguments: { encoding: 'application', values: [] },
    }),
    (error: unknown) =>
      error instanceof TemporalOperationError &&
      error.detail.code === 'DEADLINE_EXCEEDED' &&
      error.detail.retry === 'do-not-retry' &&
      workerPresence(error.detail)?.taskQueue === 'orders' &&
      workerPresence(error.detail)?.recentPollers === 0,
  );
});

test('a client deadline on a worker-dependent read does not claim a retry is safe', async () => {
  const hang: typeof globalThis.fetch = (_input, init) => {
    if (!init?.signal) throw new Error('Expected a request signal.');
    return waitForNetworkAbort(init.signal);
  };
  const transport = createHttpTransport({
    endpoint,
    context: scope,
    fetch: hang,
  });
  const query = {
    execution,
    name: 'status',
    arguments: { encoding: 'application' as const, values: [] },
  };
  await assert.rejects(
    transport.execute(workflowOperations.query, query, { timeoutMs: 50 }),
    (error: unknown) =>
      error instanceof TemporalOperationError &&
      error.detail.code === 'DEADLINE_EXCEEDED' &&
      error.detail.retry === 'unknown' &&
      /worker/.test(error.detail.message),
  );
  await assert.rejects(
    transport.execute(
      workflowOperations.describe,
      { selector: execution },
      { timeoutMs: 50 },
    ),
    (error: unknown) =>
      error instanceof TemporalOperationError &&
      error.detail.code === 'DEADLINE_EXCEEDED' &&
      error.detail.retry === 'safe-to-retry',
  );
});

test('an SDK cancellation received after the operation deadline is a deadline failure', async (context) => {
  let now = Date.now();
  context.mock.method(Date, 'now', () => now);
  const executor = createOperationExecutor([
    installOperation(workflowOperations.result, async (_, call) => {
      assert.equal(call.signal.aborted, false);
      now = call.deadline;
      throw Object.assign(new Error('SDK canceled at the deadline'), {
        code: 1,
      });
    }),
  ]);
  const result = await executor.execute(
    'workflow.result',
    { execution },
    scope,
    auth,
    { timeoutMs: 100 },
  );
  assert.equal(result.ok, false);
  assert.equal(result.error.code, 'DEADLINE_EXCEEDED');
});

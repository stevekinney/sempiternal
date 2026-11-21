import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { z } from 'zod';
import type { Operation } from '../src/operation.js';
import { operatorToolDescription } from '../src/operator-mcp.js';
import { workerOperations } from '../src/operations/workers.js';
import type { RequestContext } from '../src/server/authorization.js';
import type { CallContext, InstalledOperation } from '../src/server/execute.js';
import {
  createOperationExecutor,
  installOperation,
} from '../src/server/execute.js';
import { installWorkerDiagnosis } from '../src/server/worker-presence.js';
import { workerPresence } from '../src/worker-presence.js';
import { workflowStreamOperations } from '../src/workflow-streams.js';
import { workflowOperations } from '../src/workflow.js';
import type { WorkflowExecution } from '../src/references.js';

const execution: WorkflowExecution = {
  kind: 'workflow-execution',
  connectionId: 'local',
  namespace: 'default',
  workflowId: 'order-ord-003',
  runId: 'e6421333-fdad-4afc-8d04-ddde52541f56',
};
const scope = {
  connectionId: execution.connectionId,
  authorizationKey: 'test',
};
const allowAll: RequestContext = {
  scope,
  principal: 'test-user',
  authorize: () => 'allowed',
};
const noArguments = { encoding: 'application' as const, values: [] };

/** A handler that behaves like a Temporal call nobody answers: it waits until the deadline aborts it. */
function waitForDeadline(dispatch: boolean) {
  return async (_input: unknown, context: CallContext): Promise<never> => {
    if (dispatch) context.markDispatched();
    await new Promise((_, reject) =>
      context.signal.addEventListener('abort', () =>
        reject(Object.assign(new Error('CANCELLED'), { code: 1 })),
      ),
    );
    throw new Error('unreachable');
  };
}

type Observed = { describes: number; queues: string[] };

function fakeServer(pollers: number, observed: Observed) {
  return [
    installOperation(workflowOperations.describe, async () => {
      observed.describes++;
      return {
        execution,
        status: 'running' as const,
        statusCode: 1,
        versioningOverride: { type: 'none' as const },
        observation: { executionConfig: { taskQueue: { name: 'orders' } } },
      };
    }),
    installOperation(workerOperations.queueSection, async ({ queue }) => {
      observed.queues.push(`${queue.taskQueue}:${queue.taskType}`);
      return {
        section: 'pollers' as const,
        pollers: Array.from({ length: pollers }, (_, index) => ({
          identity: `worker-${index}`,
          ratePerSecond: 0,
          observation: {},
        })),
      };
    }),
  ];
}

function executorFor(
  operations: InstalledOperation[],
  pollers: number,
  observed: Observed = { describes: 0, queues: [] },
) {
  const all = [...operations, ...fakeServer(pollers, observed)];
  const executor = createOperationExecutor(
    installWorkerDiagnosis(all, (...arguments_) =>
      executor.execute(...arguments_),
    ),
  );
  return { executor, observed };
}

async function run<Input extends z.ZodType, Output extends z.ZodType>(
  executor: ReturnType<typeof createOperationExecutor>,
  operation: Operation<Input, Output>,
  input: z.input<Input>,
  options: {
    timeoutMs?: number;
    signal?: AbortSignal;
    request?: RequestContext;
  } = {},
) {
  const started = Date.now();
  const result = await executor.execute(
    operation.descriptor.id,
    input,
    scope,
    options.request ?? allowAll,
    { timeoutMs: options.timeoutMs ?? 400, signal: options.signal },
  );
  return { result, elapsed: Date.now() - started };
}

test('only operations a worker must answer during the request require a worker', () => {
  const required = [
    workflowOperations.query,
    workflowOperations.update,
    workflowOperations.updateWithStart,
    workflowOperations.pollUpdate,
    workflowStreamOperations.offset,
    workflowStreamOperations.poll,
  ];
  for (const operation of required)
    assert.equal(
      operation.descriptor.requiresWorker,
      true,
      operation.descriptor.id,
    );
  const notRequired = [
    workflowOperations.start,
    workflowOperations.signal,
    workflowOperations.signalWithStart,
    workflowOperations.requestCancellation,
    workflowOperations.terminate,
    workflowOperations.describe,
    workflowOperations.history,
    workerOperations.queueSection,
  ];
  for (const operation of notRequired)
    assert.equal(
      operation.descriptor.requiresWorker,
      false,
      operation.descriptor.id,
    );
});

test('a query nobody polls for says no worker is polling and is not retried blindly', async () => {
  const { executor, observed } = executorFor(
    [installOperation(workflowOperations.query, waitForDeadline(false))],
    0,
  );
  const { result, elapsed } = await run(executor, workflowOperations.query, {
    execution,
    name: 'status',
    arguments: noArguments,
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'DEADLINE_EXCEEDED');
  assert.equal(result.error.retry, 'do-not-retry');
  assert.match(result.error.message, /No worker/);
  assert.match(result.error.message, /orders/);
  assert.deepEqual(workerPresence(result.error), {
    taskQueue: 'orders',
    recentPollers: 0,
    observedAt: workerPresence(result.error)?.observedAt,
  });
  assert.deepEqual(observed.queues, ['orders:workflow']);
  // The diagnosis fits inside the caller's deadline instead of extending it.
  assert.ok(elapsed < 600, `took ${elapsed} ms`);
});

test('a query that times out while workers poll keeps its retry guidance and reports them', async () => {
  const { executor } = executorFor(
    [installOperation(workflowOperations.query, waitForDeadline(false))],
    2,
  );
  const { result } = await run(executor, workflowOperations.query, {
    execution,
    name: 'status',
    arguments: noArguments,
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'DEADLINE_EXCEEDED');
  assert.equal(result.error.retry, 'safe-to-retry');
  assert.match(result.error.message, /2 workers/);
  assert.equal(workerPresence(result.error)?.recentPollers, 2);
});

test('an update nobody polls for stays reconcile-first and says it has not run', async () => {
  const audits: string[] = [];
  const operations = [
    installOperation(workflowOperations.update, waitForDeadline(true)),
    ...fakeServer(0, { describes: 0, queues: [] }),
  ];
  const executor = createOperationExecutor(
    installWorkerDiagnosis(operations, (...arguments_) =>
      executor.execute(...arguments_),
    ),
    {
      audit: (event) => {
        if (event.operationId === 'workflow.update')
          audits.push(`${event.phase}:${event.status ?? ''}`);
      },
    },
  );
  const { result } = await run(executor, workflowOperations.update, {
    execution,
    updateId: 'approve-1',
    name: 'approve',
    arguments: noArguments,
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'UNKNOWN_OUTCOME');
  assert.equal(result.error.retry, 'reconcile-first');
  assert.equal(result.error.outcome, 'unknown');
  assert.deepEqual(result.error.correlation, { updateId: 'approve-1' });
  assert.match(result.error.message, /No worker/);
  assert.match(result.error.message, /poll-update/);
  assert.equal(workerPresence(result.error)?.recentPollers, 0);
  assert.deepEqual(audits, ['start:', 'indeterminate:UNKNOWN_OUTCOME']);
});

test('update-with-start diagnoses the task queue it names without describing a run', async () => {
  const { executor, observed } = executorFor(
    [
      installOperation(
        workflowOperations.updateWithStart,
        waitForDeadline(true),
      ),
    ],
    0,
  );
  const { result } = await run(executor, workflowOperations.updateWithStart, {
    namespace: 'default',
    workflowId: 'order-ord-004',
    workflowType: 'order',
    taskQueue: 'checkout',
    requestId: '0b8b3f0e-6c55-4c1e-9d0b-0b3c6f1b2a10',
    arguments: noArguments,
    update: { updateId: 'u-1', name: 'approve', arguments: noArguments },
  });
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(workerPresence(result.error)?.taskQueue, 'checkout');
  assert.equal(observed.describes, 0);
});

test('a caller without access to the task queue gets no poller details', async () => {
  const { executor } = executorFor(
    [installOperation(workflowOperations.query, waitForDeadline(false))],
    0,
  );
  const { result } = await run(
    executor,
    workflowOperations.query,
    { execution, name: 'status', arguments: noArguments },
    {
      request: {
        ...allowAll,
        authorize: ({ operation }) =>
          operation.id === workerOperations.queueSection.descriptor.id
            ? 'forbidden'
            : 'allowed',
      },
    },
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'DEADLINE_EXCEEDED');
  assert.equal(workerPresence(result.error), undefined);
  assert.doesNotMatch(result.error.message, /orders/);
});

test('a caller that cancels gets a cancellation, not a diagnosis', async () => {
  const { executor, observed } = executorFor(
    [installOperation(workflowOperations.query, waitForDeadline(false))],
    0,
  );
  const { result } = await run(
    executor,
    workflowOperations.query,
    { execution, name: 'status', arguments: noArguments },
    { timeoutMs: 5_000, signal: AbortSignal.timeout(100) },
  );
  assert.equal(result.ok, false);
  if (result.ok) return;
  assert.equal(result.error.code, 'CANCELED');
  assert.deepEqual(observed.queues, []);
});

test('the MCP tool says which operations need a running worker', () => {
  assert.match(
    operatorToolDescription(workflowOperations.query.descriptor),
    /worker/i,
  );
  assert.doesNotMatch(
    operatorToolDescription(workflowOperations.signal.descriptor),
    /worker/i,
  );
});

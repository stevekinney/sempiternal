import assert from 'node:assert/strict';
import test from 'node:test';
import { batchOperations } from '../src/operations/administration.js';

const base = {
  namespace: 'default',
  jobId: 'signal-rollout',
  reason: 'Tell the fleet to drain',
  target: { type: 'query' as const, query: "ExecutionStatus = 'Running'" },
  maxOperationsPerSecond: 10,
};

const parse = (input: Record<string, unknown>) =>
  batchOperations.start.input.safeParse({ ...base, ...input });

test('a signal batch carries the signal name and an optional input', () => {
  assert.equal(
    parse({ action: 'signal', signal: { name: 'drain' } }).success,
    true,
  );
  assert.equal(
    parse({
      action: 'signal',
      signal: {
        name: 'drain',
        input: { encoding: 'application', values: [{ now: true }] },
      },
    }).success,
    true,
  );
});

test('a signal batch without a signal name is refused', () => {
  assert.equal(parse({ action: 'signal' }).success, false);
});

test('a signal on a batch that is not a signal batch is refused', () => {
  assert.equal(
    parse({ action: 'cancel', signal: { name: 'drain' } }).success,
    false,
  );
});

test('a batch signals Workflows and never Standalone Activities', () => {
  assert.equal(
    parse({
      action: 'signal',
      signal: { name: 'drain' },
      target: { type: 'activity-query', query: 'ActivityType = "x"' },
    }).success,
    false,
  );
});

test('a signal batch sends the signal name and its encoded input to Temporal, and authorizes each Workflow as a signal', async () => {
  const { createBatchOperations } = await import('../src/server/batch.js');
  const { createPayloadEncoder } =
    await import('../src/server/data-converter.js');
  let sent: Record<string, unknown> | undefined;
  const checked: string[] = [];
  const operations = createBatchOperations(
    {
      connection: {
        withDeadline: (_: number, call: () => unknown) => call(),
        withAbortSignal: (_: AbortSignal, call: () => unknown) => call(),
      },
      workflowService: {
        startBatchOperation: async (request: Record<string, unknown>) => {
          sent = request;
          return {};
        },
      },
    } as never,
    'operator@host',
    createPayloadEncoder(),
  );
  const start = operations.find(
    (operation) => operation.descriptor.id === 'batch.start',
  );
  assert.ok(start);
  const result = await start.invoke(
    {
      ...base,
      action: 'signal',
      signal: {
        name: 'drain',
        input: { encoding: 'application', values: ['now'] },
      },
    },
    {
      scope: { connectionId: 'local' },
      principal: 'operator',
      authorize: async (check: { operation: { id: string } }) => {
        checked.push(check.operation.id);
        return 'allowed';
      },
    } as never,
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  const operation = sent?.signalOperation as {
    identity: string;
    signal: string;
    input: { payloads: unknown[] };
  };
  assert.equal(operation.signal, 'drain');
  assert.equal(operation.identity, 'operator@host');
  assert.equal(operation.input.payloads.length, 1);
  assert.equal(sent?.visibilityQuery, base.target.query);
  assert.equal('terminationOperation' in (sent ?? {}), false);
  assert.ok(checked.includes('batch.start'));
});

test('a signal batch over exact Workflows authorizes each as workflow.signal', async () => {
  const { createBatchOperations } = await import('../src/server/batch.js');
  const { createPayloadEncoder } =
    await import('../src/server/data-converter.js');
  const checked: string[] = [];
  const operations = createBatchOperations(
    {
      connection: {
        withDeadline: (_: number, call: () => unknown) => call(),
        withAbortSignal: (_: AbortSignal, call: () => unknown) => call(),
      },
      workflowService: { startBatchOperation: async () => ({}) },
    } as never,
    'operator@host',
    createPayloadEncoder(),
  );
  const start = operations.find(
    (operation) => operation.descriptor.id === 'batch.start',
  );
  assert.ok(start);
  const result = await start.invoke(
    {
      ...base,
      action: 'signal',
      signal: { name: 'drain' },
      target: {
        type: 'exact',
        executions: [
          {
            kind: 'workflow-execution',
            connectionId: 'local',
            namespace: 'default',
            workflowId: 'order-1',
            runId: '95e43c9c-04fa-450d-85dc-aa56c91243fd',
          },
        ],
      },
    },
    {
      scope: { connectionId: 'local' },
      principal: 'operator',
      authorize: async (check: { operation: { id: string } }) => {
        checked.push(check.operation.id);
        return 'allowed';
      },
    } as never,
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(checked.includes('workflow.signal'));
});

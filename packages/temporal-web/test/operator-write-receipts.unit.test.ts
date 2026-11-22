import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { canceled } from '../src/protocol.js';
import {
  createOperationExecutor,
  installOperation,
} from '../src/server/execute.js';
import { workflowOperations } from '../src/workflow.js';
import {
  runWithDurableWriteReceipt,
  durableWriteReceiptSchema,
  installDurableWriteReceipts,
} from '../src/durable-write-receipts.js';

const execution = {
  kind: 'workflow-execution' as const,
  connectionId: 'local',
  namespace: 'default',
  workflowId: 'receipt-update',
  runId: '95e43c9c-04fa-450d-85dc-aa56c91243fd',
};
const input = {
  execution,
  updateId: 'update-1',
  name: 'approve',
  arguments: { encoding: 'application' as const, values: [] },
  waitFor: 'accepted' as const,
};

test('durable Update receipt survives restart and blocks duplicate dispatch', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-update-receipt-'));
  let dispatches = 0;
  try {
    const options = {
      operation: 'workflow.update' as const,
      input,
      endpoint: 'grpc://127.0.0.1:7233',
      principal: 'operator',
      connectionId: 'local',
      directory,
      recovery: {
        operation: 'workflow.update' as const,
        execution,
        updateId: input.updateId,
      },
      invoke: async () => {
        dispatches++;
        return {
          version: 1 as const,
          ok: false as const,
          error: {
            operationId: 'workflow.update',
            code: 'UNKNOWN_OUTCOME' as const,
            message: 'response lost',
            outcome: 'unknown' as const,
            retry: 'reconcile-first' as const,
          },
        };
      },
    };
    const first = await runWithDurableWriteReceipt(options);
    assert.equal(first.ok, false);
    assert.equal(dispatches, 1);
    const second = await runWithDurableWriteReceipt(options);
    assert.equal(second.ok, false);
    assert.equal(dispatches, 1);
    if (!second.ok) {
      assert.equal(second.error.code, 'UNKNOWN_OUTCOME');
      assert.deepEqual(second.error.details?.recoveryReceipt, options.recovery);
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('accepted batch receipt records Temporal response separately from local preparation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-batch-receipt-'));
  try {
    const recovery = {
      operation: 'batch.start' as const,
      namespace: 'default',
      jobId: 'job-1',
    };
    const result = await runWithDurableWriteReceipt({
      operation: 'batch.start',
      input: {
        namespace: 'default',
        jobId: 'job-1',
        target: { type: 'query', query: 'WorkflowId = "x"' },
        action: 'terminate',
        reason: 'test',
      },
      endpoint: 'grpc://127.0.0.1:7233',
      principal: 'operator',
      connectionId: 'local',
      directory,
      recovery,
      invoke: async () => ({
        version: 1,
        ok: true,
        data: { jobId: 'job-1', state: 'running' },
      }),
    });
    assert.equal(result.ok, true);
    const files = await (await import('node:fs/promises')).readdir(directory);
    const acceptedPath = join(
      directory,
      files.find((name) => name.endsWith('.write.accepted.json'))!,
    );
    const stored = durableWriteReceiptSchema.parse(
      JSON.parse(
        await (await import('node:fs/promises')).readFile(acceptedPath, 'utf8'),
      ),
    );
    assert.equal(stored.state, 'accepted');
    assert.deepEqual(stored.recovery, recovery);
    assert.equal(Object.hasOwn(stored, 'data'), false);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('a canceled request after dispatch keeps its durable recovery identity', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'temporal-canceled-receipt-'));
  const abort = new AbortController();
  let dispatched = 0;
  try {
    const scope = { connectionId: 'local', authorizationKey: 'test' };
    const request = {
      scope,
      principal: 'operator',
      authorize: () => 'allowed' as const,
    };
    const executor = createOperationExecutor(
      installDurableWriteReceipts(
        [
          installOperation(workflowOperations.update, async (_, context) => {
            context.markDispatched();
            dispatched++;
            abort.abort();
            throw canceled('workflow.update');
          }),
        ],
        {
          directory,
          endpoint: 'grpc://127.0.0.1:7233',
          principal: request.principal,
        },
      ),
    );
    const canceledWrite = await executor.execute(
      'workflow.update',
      input,
      scope,
      request,
      { signal: abort.signal },
    );
    assert.equal(canceledWrite.ok, false);
    assert.equal(canceledWrite.error.outcome, 'unknown');
    const retry = await executor.execute(
      'workflow.update',
      input,
      scope,
      request,
    );
    assert.equal(retry.ok, false);
    assert.equal(retry.error.code, 'UNKNOWN_OUTCOME');
    assert.equal(dispatched, 1);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  reconcileReceiptOperation,
  inspectWriteReceiptOperation,
  storedReceiptOperations,
} from 'sempiternal-web';
import type { WorkflowExecution } from 'sempiternal-web';
import type { OperationExecutor, RequestContext } from 'sempiternal-web/server';
import { z } from 'zod';
import type { createSvelteParity } from './svelte-operator-parity.ts';

type Invoke = (
  operation: string,
  input: Record<string, unknown>,
) => Promise<unknown>;
const success = z.object({ ok: z.literal(true), data: z.unknown() });

export async function verifyReceiptParity({
  execution,
  taskQueue,
  executor,
  request,
  cli,
  web,
  tool,
  svelte,
}: {
  execution: WorkflowExecution;
  taskQueue: string;
  executor: OperationExecutor;
  request: RequestContext;
  cli: Invoke;
  web: Invoke;
  tool: Invoke;
  svelte: Awaited<ReturnType<typeof createSvelteParity>>;
}) {
  const { namespace } = execution;
  const requestId = randomUUID();
  const workflowId = `receipt-parity-${requestId}`;
  const started = success
    .extend({ receipt: z.object({ operationId: z.string(), runId: z.uuid() }) })
    .parse(
      await cli('workflow.start', {
        namespace,
        workflowId,
        requestId,
        taskQueue,
        workflowType: 'echoWorkflow',
        arguments: { encoding: 'application', values: ['receipt'] },
      }),
    );
  const direct: Invoke = (id, input) =>
    executor.execute(id, input, request.scope, request);
  const { get, list } = storedReceiptOperations;
  const getInput = { namespace, operationId: started.receipt.operationId };
  const expected = {
    ...getInput,
    workflowId,
    requestId,
    acceptance: {
      state: 'accepted',
      runId: started.receipt.runId,
      evidence: 'local-receipt',
    },
  };
  for (const invoke of [direct, web, cli, tool])
    assert.deepEqual(
      get.output.parse(
        success.parse(await invoke(get.descriptor.id, getInput)).data,
      ),
      expected,
    );
  assert.deepEqual(await svelte.read(get, getInput), expected);
  assert.ok(
    (await svelte.read(list, { namespace, limit: 100 })).receipts.some(
      (receipt) => receipt.operationId === getInput.operationId,
    ),
  );
  const unrelated = await executor.execute(
    get.descriptor.id,
    getInput,
    request.scope,
    { ...request, principal: 'another-operator' },
  );
  assert.equal(unrelated.ok, false);
  assert.equal(unrelated.error.code, 'FORBIDDEN');

  const receipt = {
    operation: 'workflow.start' as const,
    namespace,
    workflowId,
    requestId,
  };
  const input = {
    receipt: {
      ...receipt,
      execution: { ...execution, workflowId, runId: started.receipt.runId },
    },
  };
  const unresolved = await svelte.read(reconcileReceiptOperation, { receipt });
  assert.deepEqual(unresolved, {
    state: 'unresolved',
    reason: 'missing-run-id',
  });
  for (const invoke of [direct, web, cli, tool]) {
    const observed = reconcileReceiptOperation.output.parse(
      success.parse(
        await invoke(reconcileReceiptOperation.descriptor.id, input),
      ).data,
    );
    assert.equal(observed.state, 'observed-run');
    assert.deepEqual(observed.workflow.execution, input.receipt.execution);
  }
  const observed = await svelte.read(reconcileReceiptOperation, input);
  assert.equal(observed.state, 'observed-run');
  assert.deepEqual(observed.workflow.execution, input.receipt.execution);

  const batch = {
    namespace,
    jobId: `receipt-batch-${randomUUID()}`,
    reason: 'Receipt parity for an empty selection',
    action: 'cancel',
    maxOperationsPerSecond: 1,
    target: { type: 'query', query: `WorkflowId = "missing-${randomUUID()}"` },
  };
  success.parse(await cli('batch.start', batch));
  const batchReceipt = {
    receipt: {
      operation: 'batch.start' as const,
      namespace,
      jobId: batch.jobId,
    },
  };
  const stored = await svelte.read(inspectWriteReceiptOperation, batchReceipt);
  assert.equal(stored.state, 'accepted');
  for (const invoke of [direct, web, cli, tool]) {
    assert.deepEqual(
      inspectWriteReceiptOperation.output.parse(
        success.parse(
          await invoke(
            inspectWriteReceiptOperation.descriptor.id,
            batchReceipt,
          ),
        ).data,
      ),
      stored,
    );
    assert.equal(
      z
        .object({ ok: z.literal(false), error: z.object({ code: z.string() }) })
        .parse(await invoke('batch.start', batch)).error.code,
      'UNKNOWN_OUTCOME',
    );
  }
}

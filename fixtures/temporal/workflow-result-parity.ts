import assert from 'node:assert/strict';
import type { Client } from '@temporalio/client';
import { workflowOperations } from 'sempiternal-web';
import type { OperationInput, WorkflowExecution } from 'sempiternal-web';
import type { OperationExecutor, RequestContext } from 'sempiternal-web/server';
import { z } from 'zod';
import type { createSvelteParity } from './svelte-operator-parity.ts';

const contract = workflowOperations.result;
type Input = OperationInput<typeof contract>;
type Invoke = (id: string, input: Input) => Promise<unknown>;

export async function verifyWorkflowResultParity(options: {
  client: Client;
  taskQueue: string;
  prefix: string;
  execution: WorkflowExecution;
  executor: OperationExecutor;
  request: RequestContext;
  cli: Invoke;
  web: Invoke;
  tool: Invoke;
  svelte: Awaited<ReturnType<typeof createSvelteParity>>;
}) {
  const { client, taskQueue, prefix, execution, executor, request } = options;
  const id = contract.descriptor.id;
  const success = z.object({ ok: z.literal(true), data: contract.output });
  const library = (input: Input, timeoutMs?: number) =>
    executor.execute(id, input, request.scope, request, { timeoutMs });
  const parity = async (input: Input) => {
    const { data } = success.parse(await library(input));
    const responses = await Promise.all(
      [options.cli, options.web, options.tool].map((invoke) =>
        invoke(id, input),
      ),
    );
    const wire = success.shape.data.parse(JSON.parse(JSON.stringify(data)));
    for (const observed of responses)
      assert.deepEqual(success.parse(observed).data, wire);
    assert.deepEqual(await options.svelte.read(contract, input), wire);
    return data;
  };

  const completed = await parity({ execution });
  assert.equal(completed.status, 'completed');
  assert.deepEqual(completed.execution, execution);
  assert.ok(Number(completed.eventId) > 1);
  assert.equal(completed.result.length, 1);

  const start = async (
    type: string,
    arguments_: unknown[] = [],
    queue = taskQueue,
  ) => {
    const workflowId = `${prefix}-result-${type}`;
    const handle = await client.workflow.start(type, {
      workflowId,
      taskQueue: queue,
      args: arguments_,
    });
    return { ...execution, workflowId, runId: handle.firstExecutionRunId };
  };
  const advancing = await start('advancingWorkflow', [1]);
  const first = await parity({ execution: advancing });
  assert.equal(first.status, 'continued-as-new');
  assert.deepEqual(first.execution, advancing);
  assert.notEqual(first.nextExecution.runId, advancing.runId);
  const last = await parity({ execution: advancing, followRuns: true });
  assert.equal(last.status, 'completed');
  assert.deepEqual(last.execution, first.nextExecution);
  const denied = await executor.execute(
    id,
    { execution: advancing, followRuns: true },
    request.scope,
    {
      ...request,
      authorize: ({ resource }) =>
        resource.kind === 'workflow-execution' &&
        resource.runId === first.nextExecution.runId
          ? 'forbidden'
          : 'allowed',
    },
  );
  assert.equal(denied.ok, false);
  assert.equal(denied.error.code, 'FORBIDDEN');

  const failed = await parity({ execution: await start('failureWorkflow') });
  assert.equal(failed.status, 'failed');
  assert.equal(failed.failure?.info.type, 'application');
  assert.notEqual(failed.retryState, 'unknown');

  const pending = await start(
    'probeWorkflow',
    ['blocked'],
    `${taskQueue}-unpolled-result`,
  );
  const deadline = await library({ execution: pending }, 100);
  assert.equal(deadline.ok, false);
  assert.equal(deadline.error.code, 'DEADLINE_EXCEEDED');
  const handle = client.workflow.getHandle(pending.workflowId, pending.runId);
  assert.equal((await handle.describe()).status.name, 'RUNNING');
  const waiting = library({ execution: pending });
  await handle.terminate('result fixture cleanup');
  const terminal = success.parse(await waiting).data;
  assert.equal(terminal.status, 'terminated');
  assert.equal(terminal.reason, 'result fixture cleanup');
  assert.deepEqual(terminal.execution, pending);
}

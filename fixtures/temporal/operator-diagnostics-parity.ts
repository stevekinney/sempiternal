import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import {
  workflowMetadataOperation,
  workflowStackTraceOperation,
  workflowTraceOperation,
} from 'temporal-web';
import type { Operation, WorkflowExecution } from 'temporal-web';
import type { OperationExecutor, RequestContext } from 'temporal-web/server';
import { z } from 'zod';
import type { createSvelteParity } from './svelte-operator-parity.ts';

type Invoke = (id: string, input: Record<string, unknown>) => Promise<unknown>;
const success = z.object({ ok: z.literal(true), data: z.unknown() });
const data = (response: unknown) => success.parse(response).data;

export async function verifyOperatorDiagnosticsParity({
  client,
  execution,
  taskQueue,
  executor,
  request,
  web,
  cli,
  tool,
  svelte,
}: {
  client: Client;
  execution: WorkflowExecution;
  taskQueue: string;
  executor: OperationExecutor;
  request: RequestContext;
  web: Invoke;
  cli: Invoke;
  tool: Invoke;
  svelte: Awaited<ReturnType<typeof createSvelteParity>>;
}) {
  const { namespace } = execution;
  const direct: Invoke = (id, input) =>
    executor.execute(id, input, request.scope, request);
  async function compare<Input extends z.ZodType, Output extends z.ZodType>(
    operation: Operation<Input, Output>,
    input: z.input<Input> & Record<string, unknown>,
    stable: (result: z.output<Output>) => unknown = (result) => result,
  ) {
    const expected = operation.output.parse(
      data(await direct(operation.descriptor.id, input)),
    );
    const wire = stable(
      operation.output.parse(JSON.parse(JSON.stringify(expected))),
    );
    for (const invoke of [web, cli, tool])
      assert.deepEqual(
        stable(
          operation.output.parse(
            data(await invoke(operation.descriptor.id, input)),
          ),
        ),
        wire,
      );
    assert.deepEqual(stable(await svelte.read(operation, input)), wire);
    return expected;
  }

  const workflowId = `diagnostic-trace-${randomUUID()}`;
  const handle = await client.workflow.start('advancingWorkflow', {
    workflowId,
    taskQueue,
    args: [1],
  });
  await handle.result();
  const source = {
    ...execution,
    workflowId,
    runId: handle.firstExecutionRunId,
  };
  const trace = await compare(workflowTraceOperation, { execution: source });
  assert.equal(trace.partial, false);
  assert.equal(trace.nodes.length, 2);
  assert.ok(
    trace.edges.some(
      ({ relation, from, to, observedIn, eventId }) =>
        relation === 'successor' &&
        from.runId === source.runId &&
        observedIn.runId === source.runId &&
        to.runId !== source.runId &&
        Number(eventId) > 1,
    ),
  );
  const bounded = await svelte.read(workflowTraceOperation, {
    execution: source,
    maxRuns: 1,
  });
  assert.equal(bounded.partial, true);
  assert.equal(bounded.nodes.length, 1);

  const running = await client.workflow.start('probeWorkflow', {
    workflowId: `${workflowId}-stack`,
    taskQueue,
    args: ['ready'],
  });
  await running.query('probeState');
  const target = {
    execution: {
      ...execution,
      workflowId: running.workflowId,
      runId: running.firstExecutionRunId,
    },
  };
  try {
    const querySummary = ({
      state,
      result,
    }: {
      state: string;
      result: unknown[];
    }) => ({ state, count: result.length });
    const metadata = await compare(
      workflowMetadataOperation,
      target,
      querySummary,
    );
    assert.equal(metadata.state, 'observed');
    assert.ok(metadata.result.length);
    const stack = await compare(
      workflowStackTraceOperation,
      target,
      querySummary,
    );
    assert.equal(stack.state, 'observed');
    assert.ok(stack.result.length);
  } finally {
    await running.terminate('Workflow inspection fixture cleanup');
  }
}

import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { workflowExplainOperation, workflowOperations } from 'sempiternal-web';
import type { WorkflowExecution } from 'sempiternal-web';
import type { OperationExecutor, RequestContext } from 'sempiternal-web/server';
import { z } from 'zod';
import { operatorEntry } from '../../tooling/temporal-server.ts';
import { until } from './environment.ts';

const exec = promisify(execFile);
type Invoke = (
  operation: string,
  input: { execution: WorkflowExecution },
) => Promise<unknown>;

export async function verifyWorkflowExplainParity(
  execution: WorkflowExecution,
  {
    web,
    tool,
    executor,
    request,
    args,
  }: {
    web: Invoke;
    tool: Invoke;
    executor: OperationExecutor;
    request: RequestContext;
    args: string[];
  },
) {
  const input = { execution };
  const { scope } = request;
  const explain = workflowExplainOperation.descriptor.id;
  const read = (result: unknown) =>
    z
      .object({
        ok: z.literal(true),
        data: workflowExplainOperation.output,
      })
      .parse(result).data;
  const fields = (report: ReturnType<typeof read>) => ({
    execution: report.execution,
    status: report.workflow.status,
    events: report.events,
    blocking: report.blocking,
  });
  const expected = await until(
    'Workflow explain sees the queued task',
    async () => read(await web(explain, input)),
    ({ blocking }) =>
      blocking.work.some(
        ({ kind, eventId }) => kind === 'workflow-task' && !!eventId,
      ),
  );
  assert.equal(expected.workflow.status, 'running');
  assert.ok(
    expected.events.some(
      ({ eventId, type }) =>
        eventId === '1' && type === 'workflow-execution-started',
    ),
  );
  const flags = await exec(process.execPath, [
    operatorEntry,
    'workflow',
    'explain',
    ...args,
    '--workflow-id',
    execution.workflowId,
    '--run-id',
    execution.runId,
  ]);
  assert.deepEqual(fields(read(JSON.parse(flags.stdout))), fields(expected));
  assert.deepEqual(fields(read(await tool(explain, input))), fields(expected));
  assert.deepEqual(
    fields(read(await executor.execute(explain, input, scope, request))),
    fields(expected),
  );
  const denied = await executor.execute(explain, input, scope, {
    ...request,
    authorize: ({ operation }) =>
      operation.id === workflowOperations.history.descriptor.id
        ? 'forbidden'
        : 'allowed',
  });
  assert.deepEqual(read(denied).history, {
    state: 'unavailable',
    code: 'FORBIDDEN',
  });
  assert.deepEqual(read(denied).events, []);
}

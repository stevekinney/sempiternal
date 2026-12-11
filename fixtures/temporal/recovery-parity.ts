import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import {
  batchOperations,
  scheduleOperations,
  operationPlanOperations,
  resetPlanOperations,
  verifyOperationPlan,
  savedViewOperations,
  verifyResetPlan,
  workflowOperations,
  reconcileReceiptOperation,
} from 'sempiternal-web';
import type { WorkflowExecution } from 'sempiternal-web';
import type { OperationExecutor, RequestContext } from 'sempiternal-web/server';
import { z } from 'zod';
import { until } from './environment.ts';
import type { createSvelteParity } from './svelte-operator-parity.ts';
import { operationErrorMatches } from './environment.ts';

type Invoke = (
  operation: string,
  input: Record<string, unknown>,
) => Promise<unknown>;

export async function verifyRecoveryParity(
  execution: WorkflowExecution,
  {
    web,
    cli,
    tool,
    executor,
    request,
    client,
    svelte,
  }: {
    web: Invoke;
    cli: Invoke;
    tool: Invoke;
    executor: OperationExecutor;
    request: RequestContext;
    client: Client;
    svelte: Awaited<ReturnType<typeof createSvelteParity>>;
  },
) {
  const { namespace } = execution;
  const direct: Invoke = (id, input) =>
    executor.execute(id, input, request.scope, request);
  const read = (result: unknown) => {
    const parsed = z
      .object({ ok: z.literal(true), data: z.unknown() })
      .safeParse(result);
    assert.ok(parsed.success, JSON.stringify(result));
    return parsed.data.data;
  };
  const error = (result: unknown) =>
    z
      .object({ ok: z.literal(false), error: z.object({ code: z.string() }) })
      .parse(result).error.code;
  const reset = resetPlanOperations;
  const source = { execution };
  const points = read(await web(reset.discover.descriptor.id, source));
  for (const invoke of [cli, tool, direct])
    assert.deepEqual(
      read(await invoke(reset.discover.descriptor.id, source)),
      points,
    );
  const boundary = reset.discover.output
    .parse(points)
    .points.find(
      ({ boundary }) => boundary.type === 'workflow-task-completed',
    )?.boundary;
  assert.ok(boundary);
  assert.equal(boundary.eventType, 7);
  const started = reset.discover.output
    .parse(points)
    .points.find(({ boundary }) => boundary.type === 'workflow-task-started');
  assert.equal(started?.boundary.eventType, 6);
  assert.equal(started?.next?.type, 'workflow-task-completed');
  const input = {
    execution,
    requestId: randomUUID(),
    reason: 'Parity reset plan',
    reapply: 'none',
    workflowTaskFinishEventId: boundary.eventId,
  };
  for (const invoke of [web, cli, tool, direct]) {
    for (const [eventId, message] of [
      ['1', /Event 1 \(workflow-execution-started\) is not an eligible/],
      ['999999', /Event 999999 was not found in Run/],
    ] as const) {
      const rejected = z
        .object({
          ok: z.literal(false),
          error: z.object({
            code: z.literal('INVALID_INPUT'),
            message: z.string(),
            outcome: z.literal('not-dispatched'),
          }),
        })
        .parse(
          await invoke(reset.prepare.descriptor.id, {
            ...input,
            workflowTaskFinishEventId: eventId,
          }),
        );
      assert.match(rejected.error.message, message);
    }
  }
  const plan = await verifyResetPlan(
    read(await web(reset.prepare.descriptor.id, input)),
  );
  for (const invoke of [cli, tool, direct]) {
    const observed = await verifyResetPlan(
      read(await invoke(reset.prepare.descriptor.id, input)),
    );
    assert.deepEqual(observed.prepared.input, plan.prepared.input);
    assert.deepEqual(observed.prepared.boundary, plan.prepared.boundary);
  }
  assert.equal(
    error(
      await cli(reset.apply.descriptor.id, { plan, confirm: '0'.repeat(64) }),
    ),
    'INVALID_INPUT',
  );
  assert.equal(
    error(
      await direct(reset.apply.descriptor.id, {
        plan: { ...plan, expiresAt: plan.expiresAt + 1 },
        confirm: plan.digest,
      }),
    ),
    'INVALID_INPUT',
  );
  const applied = reset.apply.output.parse(
    read(await tool(reset.apply.descriptor.id, { plan, confirm: plan.digest })),
  );
  assert.notEqual(applied.execution.runId, execution.runId);
  assert.equal(
    error(await web(reset.apply.descriptor.id, { plan, confirm: plan.digest })),
    'CONFLICT',
  );
  const current = workflowOperations.describe.output.parse(
    read(
      await direct(workflowOperations.describe.descriptor.id, {
        selector: {
          kind: 'workflow-chain',
          connectionId: execution.connectionId,
          namespace,
          workflowId: execution.workflowId,
        },
      }),
    ),
  );
  assert.equal(current.execution.runId, applied.execution.runId);

  const views = savedViewOperations;
  const name = 'parity-workflow';
  const view = {
    name,
    sinceSeconds: 3600,
    preset: {
      version: 1,
      criteria: { namespace, query: `WorkflowId = "${execution.workflowId}"` },
    },
  };
  assert.deepEqual(read(await cli(views.save.descriptor.id, view)), view);
  const target = { namespace, name };
  assert.deepEqual(read(await tool(views.get.descriptor.id, target)), view);
  assert.deepEqual(read(await direct(views.get.descriptor.id, target)), view);
  assert.ok(
    views.list.output
      .parse(read(await web(views.list.descriptor.id, { namespace })))
      .names.includes(name),
  );
  const query = { ...target, asOf: Date.now() };
  const expected = await until(
    'the saved view returns the seeded run',
    async () =>
      views.run.output.parse(read(await web(views.run.descriptor.id, query))),
    ({ entries }) =>
      [execution.runId, applied.execution.runId].every((runId) =>
        entries.some(({ execution }) => execution.runId === runId),
      ),
  );
  const compare = (result: unknown) => {
    const { effectiveQuery, entries } = views.run.output.parse(read(result));
    return [
      effectiveQuery,
      entries.map((entry) => entry.execution.runId).sort(),
    ];
  };
  assert.match(expected.effectiveQuery, /StartTime >=/);
  for (const invoke of [cli, tool, direct])
    assert.deepEqual(compare(await invoke(views.run.descriptor.id, query)), [
      expected.effectiveQuery,
      expected.entries.map((entry) => entry.execution.runId).sort(),
    ]);
  const firstPage = views.run.output.parse(
    read(await direct(views.run.descriptor.id, { ...query, pageSize: 1 })),
  );
  assert.ok(firstPage.cursor);
  const continuation = views.run.output.parse(
    read(
      await direct(views.run.descriptor.id, {
        ...query,
        pageSize: 1,
        cursor: firstPage.cursor,
      }),
    ),
  );
  assert.equal(continuation.entries.length, 1);
  assert.notEqual(
    firstPage.entries[0]?.execution.runId,
    continuation.entries[0]?.execution.runId,
  );
  assert.equal(
    error(
      await direct(views.run.descriptor.id, {
        ...query,
        asOf: query.asOf + 1,
        cursor: firstPage.cursor,
      }),
    ),
    'INVALID_INPUT',
  );
  assert.deepEqual(read(await tool(views.delete.descriptor.id, target)), {
    deleted: true,
  });
  assert.equal(error(await cli(views.get.descriptor.id, target)), 'NOT_FOUND');

  const { prepare, apply } = operationPlanOperations;
  const workflowId = `plan-${randomUUID()}`;
  const otherWorkflowId = `${workflowId}-new`;
  const start = async (workflowId: string): Promise<WorkflowExecution> => {
    const handle = await client.workflow.start('probeWorkflow', {
      workflowId,
      taskQueue: `${workflowId}-offline`,
      args: ['the plan fixture'],
      workflowExecutionTimeout: '120s',
    });
    return { ...execution, workflowId, runId: handle.firstExecutionRunId };
  };
  const reviewed = await start(workflowId);
  const selectionQuery = `WorkflowId IN ("${workflowId}", "${otherWorkflowId}")`;
  const visible = async (count: number) =>
    until(
      `Visibility includes ${count} batch fixture Runs`,
      async () =>
        workflowOperations.search.output.parse(
          read(
            await direct('workflow.search', {
              criteria: { namespace, query: selectionQuery },
              pageSize: 10,
            }),
          ),
        ).entries,
      (entries) => entries.length === count,
    );
  await visible(1);
  const batch = {
    operation: 'batch.start',
    input: {
      namespace,
      jobId: randomUUID(),
      reason: 'parity frozen batch test',
      maxOperationsPerSecond: 1,
      action: 'terminate',
      target: { type: 'query', query: selectionQuery },
    },
  };
  const preparePlan = async (invoke: Invoke, input: Record<string, unknown>) =>
    verifyOperationPlan(read(await invoke(prepare.descriptor.id, input)));
  assert.equal(
    error(await web(prepare.descriptor.id, { request: batch })),
    'INVALID_INPUT',
  );
  const live = await preparePlan(cli, { request: batch, queryMode: 'live' });
  assert.deepEqual(live.selection, {
    type: 'live-query',
    query: selectionQuery,
  });
  const frozenInput = { request: batch, queryMode: 'freeze' };
  const frozen = await preparePlan(web, frozenInput);
  assert.deepEqual(frozen.selection, {
    type: 'frozen-query',
    query: selectionQuery,
    count: 1,
  });
  assert.deepEqual(frozen.request.input, {
    ...batch.input,
    target: { type: 'exact', executions: [reviewed] },
  });
  for (const invoke of [tool, cli, direct]) {
    const observed = await preparePlan(invoke, frozenInput);
    assert.deepEqual(observed.request, frozen.request);
    assert.deepEqual(observed.preconditions, frozen.preconditions);
  }
  const later = await start(otherWorkflowId);
  await visible(2);
  const approval = { plan: frozen, confirm: frozen.digest };
  assert.equal(
    error(
      await executor.execute(apply.descriptor.id, approval, request.scope, {
        ...request,
        authorize: ({ operation, resource }) =>
          operation.id === 'workflow.terminate' &&
          resource.kind === 'workflow-execution'
            ? 'forbidden'
            : 'allowed',
      }),
    ),
    'FORBIDDEN',
  );
  assert.equal(
    error(
      await cli(apply.descriptor.id, { ...approval, confirm: '0'.repeat(64) }),
    ),
    'INVALID_INPUT',
  );
  assert.equal(
    error(
      await tool(apply.descriptor.id, {
        ...approval,
        plan: { ...frozen, limitations: [] },
      }),
    ),
    'INVALID_INPUT',
  );
  assert.equal(
    apply.output.parse(read(await tool(apply.descriptor.id, approval))).outcome,
    'accepted',
  );
  const completed = await until(
    'frozen batch completion',
    async () =>
      batchOperations.describe.output.parse(
        read(
          await direct('batch.describe', {
            namespace,
            jobId: batch.input.jobId,
          }),
        ),
      ),
    ({ state }) => state === 'completed',
  );
  assert.equal(completed.completeOperationCount, '1');
  const receipt = {
    receipt: {
      operation: 'batch.start' as const,
      namespace,
      jobId: batch.input.jobId,
    },
  };
  const recovered = await svelte.read(reconcileReceiptOperation, receipt);
  assert.equal(recovered.state, 'observed-batch');
  assert.equal(recovered.batch.jobId, completed.jobId);
  const status = async (selector: WorkflowExecution) =>
    workflowOperations.describe.output.parse(
      read(await direct('workflow.describe', { selector })),
    ).status;
  assert.equal(await status(reviewed), 'terminated');
  assert.equal(await status(later), 'running');
  assert.equal(error(await direct(apply.descriptor.id, approval)), 'CONFLICT');

  const terminate = await preparePlan(cli, {
    request: {
      operation: 'workflow.terminate',
      input: { execution: later, reason: 'complete the plan fixture' },
    },
  });
  assert.equal(
    apply.output.parse(
      read(
        await web(apply.descriptor.id, {
          plan: terminate,
          confirm: terminate.digest,
        }),
      ),
    ).outcome,
    'accepted',
  );
  assert.equal(await status(later), 'terminated');
  assert.equal(
    error(
      await cli(apply.descriptor.id, {
        plan: terminate,
        confirm: terminate.digest,
      }),
    ),
    'CONFLICT',
  );
  const deletion = await preparePlan(tool, {
    request: { operation: 'workflow.delete', input: { execution: later } },
  });
  assert.equal(
    apply.output.parse(
      read(
        await cli(apply.descriptor.id, {
          plan: deletion,
          confirm: deletion.digest,
        }),
      ),
    ).outcome,
    'accepted',
  );

  const schedule = { namespace, scheduleId: `plan-${randomUUID()}` };
  const duration = { seconds: '60', nanos: 0 };
  const created = await direct(scheduleOperations.create.descriptor.id, {
    ...schedule,
    requestId: randomUUID(),
    definition: {
      intervals: [{ every: duration }],
      paused: true,
      workflow: {
        workflowId: `${schedule.scheduleId}-workflow`,
        workflowType: 'probeWorkflow',
        taskQueue: `${schedule.scheduleId}-offline`,
        arguments: { encoding: 'application', values: [] },
      },
    },
  });
  read(created);
  for (const invoke of [cli, web, tool, direct])
    assert.equal(
      error(await invoke(scheduleOperations.delete.descriptor.id, schedule)),
      'FORBIDDEN',
    );
  await assert.rejects(
    svelte.command(scheduleOperations.delete, schedule),
    operationErrorMatches('FORBIDDEN'),
  );
  const scheduleRequest = {
    request: { operation: 'schedule.delete', input: schedule },
  };
  const reviewedSchedule = await preparePlan(web, scheduleRequest);
  assert.ok(reviewedSchedule.preconditions.at(-1)?.revision);
  assert.equal(
    error(
      await web(apply.descriptor.id, {
        plan: reviewedSchedule,
        confirm: '0'.repeat(64),
      }),
    ),
    'INVALID_INPUT',
  );
  read(await direct(scheduleOperations.describe.descriptor.id, schedule));
  assert.deepEqual(
    read(
      await cli(operationPlanOperations.show.descriptor.id, {
        plan: reviewedSchedule,
      }),
    ),
    reviewedSchedule,
  );
  assert.equal(
    error(
      await tool(operationPlanOperations.show.descriptor.id, {
        plan: { ...reviewedSchedule, limitations: [] },
      }),
    ),
    'INVALID_INPUT',
  );
  for (const invoke of [cli, tool, direct]) {
    const observed = await preparePlan(invoke, scheduleRequest);
    assert.deepEqual(observed.request, reviewedSchedule.request);
    assert.deepEqual(observed.preconditions, reviewedSchedule.preconditions);
  }
  assert.deepEqual(
    (
      await svelte.read(operationPlanOperations.prepare, {
        request: { operation: 'schedule.delete', input: schedule },
      })
    ).preconditions,
    reviewedSchedule.preconditions,
  );
  assert.equal(
    apply.output.parse(
      read(
        await tool(apply.descriptor.id, {
          plan: reviewedSchedule,
          confirm: reviewedSchedule.digest,
        }),
      ),
    ).outcome,
    'accepted',
  );
}

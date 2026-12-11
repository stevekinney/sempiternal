import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  scheduleOperations,
  operationPlanOperations,
  workflowExecutionSchema,
  workflowOperations,
} from 'sempiternal-web';
import type {
  OperationInput,
  OperationOutput,
  OperationTransport,
} from 'sempiternal-web';
import { operationErrorMatches, until } from './environment.ts';

const time = (date: string) => ({
  seconds: String(Date.parse(date) / 1000),
  nanos: 0,
});
const duration = (seconds: number) => ({ seconds: String(seconds), nanos: 0 });
export async function verifyScheduleOperations({
  transport,
  namespace,
  prefix,
  taskQueue,
}: {
  transport: OperationTransport;
  namespace: string;
  prefix: string;
  taskQueue: string;
}) {
  const scheduleId = `${prefix}-schedule`;
  const target = { namespace, scheduleId };
  const definition = {
    cron: ['0 9 8-10 3 *'],
    timezone: 'America/Denver',
    overlap: 'skip',
    catchupWindow: duration(900),
    paused: true,
    workflow: {
      workflowType: 'probeWorkflow',
      taskQueue,
      workflowId: `${scheduleId}-workflow`,
      arguments: { encoding: 'application', values: ['schedule action'] },
      executionTimeout: duration(120),
    },
  } satisfies OperationInput<typeof scheduleOperations.create>['definition'];
  const describe = (signal?: AbortSignal) =>
    transport.execute(scheduleOperations.describe, target, { signal });
  const patch = (
    change: OperationInput<typeof scheduleOperations.patch>['change'],
  ) =>
    transport.execute(scheduleOperations.patch, {
      ...target,
      requestId: randomUUID(),
      change,
    });
  const update = (
    conflictToken: string,
    definition: OperationInput<typeof scheduleOperations.update>['definition'],
  ) =>
    transport.execute(scheduleOperations.update, {
      ...target,
      requestId: randomUUID(),
      conflictToken,
      definition,
    });

  assert.equal(
    (
      await transport.execute(scheduleOperations.create, {
        ...target,
        requestId: randomUUID(),
        definition: {
          ...definition,
          cron: undefined,
          intervals: [{ every: duration(86400) }],
        },
      })
    ).outcome,
    'accepted',
  );
  const original = await describe();
  assert.equal(original.schedule.state.paused, true);
  assert.equal(original.schedule.spec.timezoneName, definition.timezone);
  assert.equal(original.schedule.policies.overlapPolicy, 'skip');
  assert.equal(original.schedule.policies.catchupWindow?.seconds, '900');

  const intervals = await transport.execute(scheduleOperations.matchingTimes, {
    ...target,
    start: time('2025-03-08T00:00:01Z'),
    end: time('2025-03-10T00:00:01Z'),
  });
  assert.deepEqual(
    intervals.times,
    ['2025-03-09T00:00:00Z', '2025-03-10T00:00:00Z'].map(time),
  );

  await until(
    'Schedule listing',
    (signal) =>
      transport.execute(
        scheduleOperations.list,
        { namespace, pageSize: 10 },
        { signal },
      ),
    (listing) =>
      listing.entries.some((entry) => entry.scheduleId === scheduleId),
  );
  const count = await transport.execute(scheduleOperations.count, {
    namespace,
  });
  assert.equal(count.count, '1');

  assert.equal(
    (
      await update(original.conflictToken, {
        ...definition,
        notes: 'first writer',
        catchupWindow: duration(1800),
      })
    ).outcome,
    'accepted',
  );
  const updated = await until(
    'Schedule update',
    describe,
    (snapshot) => snapshot.schedule.state.notes === 'first writer',
  );
  assert.notEqual(updated.conflictToken, original.conflictToken);
  assert.equal(updated.schedule.policies.catchupWindow?.seconds, '1800');
  const matching = await transport.execute(scheduleOperations.matchingTimes, {
    ...target,
    start: time('2025-03-08T00:00:00Z'),
    end: time('2025-03-11T00:00:00Z'),
  });
  const expectedTimes = [
    '2025-03-08T16:00:00Z',
    '2025-03-09T15:00:00Z',
    '2025-03-10T15:00:00Z',
  ].map(time);
  assert.deepEqual(matching.times, expectedTimes);
  // The workflow-backed scheduler acknowledges receipt before checking the token.
  const stale = await update(original.conflictToken, {
    ...definition,
    notes: 'stale writer',
    catchupWindow: duration(2700),
  });
  assert.equal(stale.outcome, 'accepted');
  assert.equal(
    (await patch({ type: 'pause', note: 'paused after competing writes' }))
      .outcome,
    'accepted',
  );
  const paused = await until(
    'Schedule pause after competing writes',
    describe,
    (snapshot) =>
      snapshot.schedule.state.notes === 'paused after competing writes',
  );
  assert.equal(paused.schedule.state.paused, true);
  assert.equal(paused.schedule.policies.catchupWindow?.seconds, '1800');

  assert.equal((await patch({ type: 'trigger' })).outcome, 'accepted');
  const first = await until(
    'manual Schedule action',
    describe,
    (snapshot) => snapshot.info.actionCount === '1',
  );
  assert.ok(first.info.recentActions[0]);
  const actionExecution = (
    action: OperationOutput<
      typeof scheduleOperations.describe
    >['info']['recentActions'][number],
  ) => {
    assert.ok(action.type === 'workflow');
    return workflowExecutionSchema.parse({
      kind: 'workflow-execution',
      namespace,
      connectionId: transport.context.connectionId,
      ...action.execution,
    });
  };
  const firstExecution = actionExecution(first.info.recentActions[0]);
  assert.equal(
    (
      await transport.execute(workflowOperations.describe, {
        selector: firstExecution,
      })
    ).status,
    'running',
  );
  assert.equal((await patch({ type: 'trigger' })).outcome, 'accepted');
  const skipped = await until(
    'Schedule overlap skip',
    describe,
    (snapshot) => snapshot.info.overlapSkipped === '1',
  );
  assert.equal(skipped.info.actionCount, '1');
  assert.deepEqual(skipped.info.recentActions, first.info.recentActions);

  const windows = expectedTimes.map(({ seconds }) => ({
    start: { seconds: String(BigInt(seconds) - 1800n), nanos: 0 },
    end: { seconds: String(BigInt(seconds) + 1800n), nanos: 0 },
    overlap: 'allow-all' as const,
  }));
  await assert.rejects(
    patch({ type: 'backfill', windows: [...windows, ...windows] }),
    operationErrorMatches('INVALID_INPUT', 'not-dispatched'),
  );
  await assert.rejects(
    patch({
      type: 'backfill',
      windows: [
        {
          start: time('2025-03-08T00:00:00Z'),
          end: time('2025-03-09T00:00:01Z'),
        },
      ],
    }),
    operationErrorMatches('INVALID_INPUT', 'not-dispatched'),
  );
  const backfillPlan = await transport.execute(
    operationPlanOperations.prepare,
    {
      request: {
        operation: 'schedule.patch',
        input: {
          ...target,
          requestId: randomUUID(),
          change: { type: 'backfill', windows },
        },
      },
    },
  );
  assert.equal(backfillPlan.preconditions.at(-1)?.estimatedActions, 3);
  assert.equal(
    (await describe()).info.actionCount,
    '1',
    'Preview left the Schedule unchanged',
  );
  assert.equal(
    (
      await transport.execute(operationPlanOperations.apply, {
        plan: backfillPlan,
        confirm: backfillPlan.digest,
      })
    ).outcome,
    'accepted',
  );
  const backfilled = await until(
    'three backfilled Schedule actions',
    describe,
    (snapshot) => snapshot.info.actionCount === '4',
  );
  assert.equal(backfilled.info.recentActions.length, 4);
  const historical = backfilled.info.recentActions.filter(
    (action) =>
      action.type === 'workflow' &&
      action.execution.runId !== firstExecution.runId,
  );
  assert.deepEqual(
    historical
      .map((action) => action.scheduleTime)
      .sort((left, right) => Number(left.seconds) - Number(right.seconds)),
    expectedTimes,
  );
  const executions = backfilled.info.recentActions.map(actionExecution);
  assert.equal(new Set(executions.map(({ runId }) => runId)).size, 4);
  for (const execution of executions) {
    const response = await transport.execute(workflowOperations.describe, {
      selector: execution,
    });
    assert.deepEqual(response.execution, execution);
    assert.equal(response.workflowType, 'probeWorkflow');
    assert.equal(response.status, 'running');
    await transport.execute(workflowOperations.signal, {
      execution,
      name: 'finishProbe',
      requestId: randomUUID(),
      arguments: { encoding: 'application', values: ['schedule complete'] },
    });
  }
  await until(
    'linked Schedule executions completed',
    (signal) =>
      Promise.all(
        executions.map((selector) =>
          transport.execute(
            workflowOperations.describe,
            { selector },
            { signal },
          ),
        ),
      ),
    (runs) => runs.every(({ status }) => status === 'completed'),
  );
  const prepareDelete = () =>
    transport.execute(operationPlanOperations.prepare, {
      request: { operation: 'schedule.delete', input: target },
    });
  const staleDelete = await prepareDelete();
  assert.equal(
    (await patch({ type: 'resume', note: 'resumed by fixture' })).outcome,
    'accepted',
  );
  const resumed = await until(
    'active Schedule',
    describe,
    (snapshot) => !snapshot.schedule.state.paused,
  );
  assert.equal(resumed.schedule.state.notes, 'resumed by fixture');
  await assert.rejects(
    transport.execute(operationPlanOperations.apply, {
      plan: staleDelete,
      confirm: staleDelete.digest,
    }),
    operationErrorMatches('CONFLICT', 'not-dispatched'),
  );
  const currentDelete = await prepareDelete();
  await transport.execute(operationPlanOperations.apply, {
    plan: currentDelete,
    confirm: currentDelete.digest,
  });
  await assert.rejects(
    transport.execute(scheduleOperations.describe, target),
    operationErrorMatches('NOT_FOUND'),
  );

  return {
    scheduleId,
    timezone: definition.timezone,
    catchupWindow: paused.schedule.policies.catchupWindow,
    matchingTimes: matching.times,
    staleAcknowledgement: stale.outcome,
    overlapSkipped: skipped.info.overlapSkipped,
    executions,
  };
}

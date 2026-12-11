import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import type { Client } from '@temporalio/client';
import type { WorkflowBundleWithSourceMap } from '@temporalio/worker';
import {
  advancedOperations,
  extensionListOperation,
  operationCapabilitiesOperation,
  projectStatusOperation,
  savedViewOperations,
  taskQueueVersioningOperations,
  workflowMetadataOperation,
  workflowStackTraceOperation,
  workflowTraceOperation,
} from 'sempiternal-web';
import type { Operation, WorkflowExecution } from 'sempiternal-web';
import type { OperationExecutor, RequestContext } from 'sempiternal-web/server';
import { z } from 'zod';
import { parityExtensionOperation } from './application-manifest-fixture.ts';
import type { createSvelteParity } from './svelte-operator-parity.ts';
import { verifyQueueDiagnosisParity } from './task-queue-diagnosis-parity.ts';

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
  address,
  capacityDirectory,
  workflowBundle,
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
  address: string;
  capacityDirectory: string;
  workflowBundle: WorkflowBundleWithSourceMap;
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

  await compare(
    operationCapabilitiesOperation,
    {
      namespace,
      checks: [
        { operation: 'workflow.describe', input: { selector: execution } },
        {
          operation: 'workflow.describe',
          input: { selector: { ...execution, namespace: 'other' } },
        },
        { operation: 'host.server.start', input: { preset: 'development' } },
        {
          operation: 'schedule.describe',
          input: { namespace, scheduleId: 'status-probe' },
        },
      ],
    },
    ({ checks }) => {
      assert.deepEqual(
        checks.map(({ installation, authorization }) => [
          installation,
          authorization,
        ]),
        [
          ['installed', 'allowed'],
          ['installed', 'forbidden'],
          ['host-configuration-required', 'not-applicable'],
          ['installed', 'allowed'],
        ],
      );
      assert.equal(checks[3]?.serverSupport?.state, 'advertised');
      return checks;
    },
  );
  await compare(
    projectStatusOperation,
    {
      namespace,
      queues: [
        {
          kind: 'task-queue',
          connectionId: request.scope.connectionId,
          namespace,
          taskQueue,
        },
      ],
      executions: [execution],
    },
    ({ queues, executions }) => {
      assert.equal(queues[0]?.observation.state, 'observed');
      assert.equal(executions[0]?.observation.state, 'observed');
      return {
        queues: queues.map(({ queue }) => queue),
        executions: executions.map(({ observation }) =>
          observation.state === 'observed'
            ? observation.data
            : observation.state,
        ),
      };
    },
  );
  const view = {
    name: 'pre-ui-parity',
    preset: {
      version: 1,
      criteria: { namespace, query: `WorkflowId = "${execution.workflowId}"` },
    },
  };
  data(await direct(savedViewOperations.save.descriptor.id, view));
  const bundle = await compare(savedViewOperations.export, {
    namespace,
    project: 'sempiternal',
    names: [view.name],
  });
  assert.equal(bundle.views.length, 1);
  for (const invoke of [direct, web, tool, cli]) {
    assert.deepEqual(
      savedViewOperations.import.output.parse(
        data(
          await invoke(savedViewOperations.import.descriptor.id, {
            namespace,
            bundle,
          }),
        ),
      ),
      {
        imported: [],
        skipped: [view.name],
      },
    );
  }
  assert.deepEqual(
    await svelte.command(savedViewOperations.import, { namespace, bundle }),
    { imported: [], skipped: [view.name] },
  );
  await compare(
    savedViewOperations.run,
    { namespace, name: view.name, enrichment: { max: 1 }, asOf: Date.now() },
    ({ enriched }) => {
      assert.equal(enriched.length, 1);
      assert.equal(enriched[0]?.state, 'observed');
      return enriched;
    },
  );
  await verifyQueueDiagnosisParity({
    client,
    execution,
    taskQueue,
    request,
    direct,
    web,
    cli,
    tool,
    svelte,
    compare,
    address,
    capacityDirectory,
    workflowBundle,
  });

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

  const extensions = await compare(extensionListOperation, { namespace });
  assert.deepEqual(
    extensions.extensions.map(({ id }) => id),
    ['fixture-extension'],
  );
  assert.deepEqual(await compare(parityExtensionOperation, { namespace }), {
    namespace,
  });
  await compare(advancedOperations.systemInfo, {});
  const attributes = await compare(advancedOperations.searchAttributes, {});
  assert.ok(Object.keys(attributes.searchAttributes).length);

  const routing = taskQueueVersioningOperations;
  const compatibility = { namespace, taskQueue: `${taskQueue}-legacy-sets` };
  contentCommand(
    await cli(routing.updateCompatibility.descriptor.id, {
      ...compatibility,
      change: { type: 'add-default-set', buildId: 'legacy-fixture-build' },
    }),
  );
  const sets = await compare(routing.compatibility, compatibility);
  assert.ok(
    sets.majorVersionSets.some(
      ({ defaultBuildId, buildIds }) =>
        defaultBuildId === 'legacy-fixture-build' &&
        buildIds.includes(defaultBuildId),
    ),
  );
  const rules = { namespace, taskQueue: `${taskQueue}-legacy-rules` };
  const reachability = await compare(routing.reachability, {
    namespace,
    buildIds: ['legacy-fixture-build'],
    taskQueues: [compatibility.taskQueue],
    reachability: 'open-workflows',
  });
  assert.equal(
    reachability.buildIdReachability[0]?.buildId,
    'legacy-fixture-build',
  );
  const before = await compare(routing.rules, rules);
  assert.ok(before.conflictToken);
  const changed = await svelte.command(routing.updateRules, {
    ...rules,
    conflictToken: before.conflictToken,
    operation: {
      type: 'insert-assignment',
      index: 0,
      rule: { targetBuildId: 'legacy-fixture-rule' },
    },
  });
  const after = await compare(routing.rules, rules);
  assert.notEqual(after.conflictToken, before.conflictToken);
  assert.equal(after.conflictToken, changed.conflictToken);
  assert.equal(
    after.assignmentRules[0]?.rule.targetBuildId,
    'legacy-fixture-rule',
  );
}

function contentCommand(response: unknown) {
  assert.equal(
    z.object({ outcome: z.string() }).parse(data(response)).outcome,
    'accepted',
  );
}

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  namespaceOperations,
  deploymentOperations,
  nexusOperations,
  reconciliationOperations,
  scheduleOperations,
} from 'sempiternal-web';
import type { ReconciliationDesired } from 'sempiternal-web';
import type { OperationExecutor, RequestContext } from 'sempiternal-web/server';
import { z } from 'zod';
import type { createSvelteParity } from './svelte-operator-parity.ts';

type Invoke = (id: string, input: Record<string, unknown>) => Promise<unknown>;
const success = z.object({ ok: z.literal(true), data: z.unknown() });
const content = (value: unknown) => success.parse(value).data;

export async function verifyReconciliationParity({
  namespace,
  prefix,
  executor,
  request,
  cli,
  web,
  tool,
  svelte,
}: {
  namespace: string;
  prefix: string;
  executor: OperationExecutor;
  request: RequestContext;
  cli: Invoke;
  web: Invoke;
  tool: Invoke;
  svelte: Awaited<ReturnType<typeof createSvelteParity>>;
}) {
  const { prepare, apply } = reconciliationOperations;
  const direct: Invoke = (id, input) =>
    executor.execute(id, input, request.scope, request);
  const preview = async (desired: ReconciliationDesired) => {
    const input = { desired: [desired] as [ReconciliationDesired] };
    const plan = await svelte.read(prepare, input);
    for (const invoke of [direct, web, cli, tool]) {
      const other = prepare.output.parse(
        content(await invoke(prepare.descriptor.id, input)),
      );
      assert.deepEqual(other.changes, plan.changes);
    }
    return plan;
  };
  const describe = namespaceOperations.describe;
  const original = describe.output.parse(
    content(await direct(describe.descriptor.id, { namespace })),
  );
  const description = `${prefix} reconciled description`;
  const desired = {
    type: 'namespace',
    namespace,
    set: { description },
    clear: [],
  } satisfies ReconciliationDesired;
  const plan = await preview(desired);
  assert.equal(plan.changes[0].type, 'update');
  assert.equal(
    describe.output.parse(
      content(await web(describe.descriptor.id, { namespace })),
    ).namespaceInfo.description,
    original.namespaceInfo.description,
  );
  await svelte.command(apply, { plan, confirm: plan.digest });
  assert.equal(
    describe.output.parse(
      content(await tool(describe.descriptor.id, { namespace })),
    ).namespaceInfo.description,
    description,
  );
  const noop = await preview(desired);
  assert.equal(noop.changes[0].type, 'noop');
  content(await cli(apply.descriptor.id, { plan: noop, confirm: noop.digest }));
  const stale = await web(apply.descriptor.id, { plan, confirm: plan.digest });
  assert.equal(
    z
      .object({ ok: z.literal(false), error: z.object({ code: z.string() }) })
      .parse(stale).error.code,
    'CONFLICT',
  );

  const scheduleId = `${prefix}-reconcile-schedule`;
  content(
    await direct(scheduleOperations.create.descriptor.id, {
      namespace,
      scheduleId,
      requestId: randomUUID(),
      definition: {
        intervals: [{ every: { seconds: '3600', nanos: 0 } }],
        paused: true,
        workflow: {
          workflowId: `${scheduleId}-workflow`,
          workflowType: 'echoWorkflow',
          taskQueue: `${scheduleId}-unpolled`,
          arguments: { encoding: 'application', values: [] },
        },
      },
    }),
  );
  const change = await preview({
    type: 'schedule',
    namespace,
    scheduleId,
    set: { paused: false, notes: 'Fixture review' },
    clear: [],
  });
  assert.equal(change.changes[0].before.paused, true);
  content(
    await tool(apply.descriptor.id, { plan: change, confirm: change.digest }),
  );
  assert.equal(
    scheduleOperations.describe.output.parse(
      content(
        await web(scheduleOperations.describe.descriptor.id, {
          namespace,
          scheduleId,
        }),
      ),
    ).schedule.state.paused,
    false,
  );
  const searchAttribute = 'ReconciliationKeyword';
  const search = await preview({
    type: 'search-attributes',
    namespace,
    set: { [searchAttribute]: 'keyword' },
    clear: [],
  });
  await svelte.command(apply, { plan: search, confirm: search.digest });
  const attributeInput = { namespace };
  const attributeOperation = namespaceOperations.searchAttributeSchema;
  for (const result of [
    await svelte.read(attributeOperation, attributeInput),
    ...(await Promise.all(
      [direct, web, cli, tool].map(async (invoke) =>
        attributeOperation.output.parse(
          content(
            await invoke(attributeOperation.descriptor.id, attributeInput),
          ),
        ),
      ),
    )),
  ]) {
    assert.equal(result.customAttributes[searchAttribute], 'keyword');
    assert.equal(
      typeof z
        .record(z.string(), z.unknown())
        .parse(result.observation.customAttributes)[searchAttribute],
      'number',
    );
  }
  const unchangedSearch = await preview(search.desired[0]);
  assert.equal(unchangedSearch.changes[0].type, 'noop');
  const remove = await preview({
    type: 'search-attributes',
    namespace,
    set: {},
    clear: [searchAttribute],
  });
  assert.equal(remove.changes[0].before[searchAttribute], 'keyword');
  content(
    await cli(apply.descriptor.id, { plan: remove, confirm: remove.digest }),
  );
  assert.equal(
    (
      await svelte.read(namespaceOperations.searchAttributeSchema, {
        namespace,
      })
    ).customAttributes[searchAttribute],
    undefined,
  );

  const createdEndpoint = nexusOperations.createEndpoint.output.parse(
    content(
      await direct(nexusOperations.createEndpoint.descriptor.id, {
        name: `${prefix}-reconcile`,
        targetNamespace: namespace,
        taskQueue: `${prefix}-nexus-old`,
      }),
    ),
  );
  const endpointId = createdEndpoint.endpoint.id;
  const nextQueue = `${prefix}-nexus-new`;
  const endpoint = await preview({
    type: 'nexus-endpoint',
    endpointId,
    set: { taskQueue: nextQueue },
    clear: [],
  });
  assert.equal(endpoint.changes[0].version, createdEndpoint.endpoint.version);
  await svelte.command(apply, { plan: endpoint, confirm: endpoint.digest });
  const endpointState = await svelte.read(nexusOperations.describeEndpoint, {
    endpointId,
  });
  assert.equal(endpointState.endpoint.target.type, 'worker');
  assert.equal(endpointState.endpoint.target.taskQueue, nextQueue);

  const deployment = `${prefix}-reconcile`;
  content(
    await direct(deploymentOperations.create.descriptor.id, {
      namespace,
      deployment,
      requestId: randomUUID(),
    }),
  );
  const manager = await preview({
    type: 'worker-deployment',
    namespace,
    deployment,
    set: { manager: 'fixture-reconciliation' },
    clear: [],
  });
  assert.ok(manager.changes[0].version);
  content(
    await tool(apply.descriptor.id, { plan: manager, confirm: manager.digest }),
  );
  assert.equal(
    (
      await svelte.read(deploymentOperations.describe, {
        namespace,
        deployment,
      })
    ).workerDeploymentInfo.managerIdentity,
    'fixture-reconciliation',
  );
}

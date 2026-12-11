import assert from 'node:assert/strict';
import {
  clusterOperations,
  failureSchema,
  successSchema,
  verifyOperationPlan,
} from 'sempiternal-web';
import { z } from 'zod';
import { startTemporalServer, until } from './environment.ts';

const clusterEnvelope = z.union([successSchema, failureSchema]);

export async function verifyClusterPlanParity({
  web,
  cli,
  tool,
  serverExecutable,
}: {
  web: (operation: string, input: Record<string, unknown>) => Promise<unknown>;
  cli: (
    operation: string,
    input: Record<string, unknown>,
    cluster?: boolean,
  ) => Promise<unknown>;
  tool: (operation: string, input: Record<string, unknown>) => Promise<unknown>;
  serverExecutable: string;
}) {
  const noGrant = failureSchema.parse(await cli('cluster.list', {}, false));
  assert.equal(noGrant.error.code, 'FORBIDDEN');
  await using remote = await startTemporalServer(['default'], {
    serverExecutable,
    cluster: { name: 'remote', initialFailoverVersion: 2 },
  });
  const configured = clusterEnvelope.parse(
    await cli('cluster.connect', {
      address: remote.address,
      connectionEnabled: true,
      replicationEnabled: false,
    }),
  );
  assert.equal(configured.ok, true, JSON.stringify(configured));
  const page = successSchema.parse(await web('cluster.list', { pageSize: 1 }));
  const first = clusterOperations.list.output.parse(page.data);
  assert.equal(first.entries.length, 1);
  assert.ok(first.cursor);
  const next = { pageSize: 1, cursor: first.cursor };
  const nextPage = failureSchema.parse(await web('cluster.list', next));
  assert.equal(nextPage.error.code, 'INVALID_RESPONSE');
  assert.deepEqual(await cli('cluster.list', next), nextPage);
  assert.deepEqual(await tool('cluster.list', next), nextPage);
  const listing = successSchema.parse(await web('cluster.list', {}));
  assert.deepEqual(await cli('cluster.list', {}), listing);
  assert.deepEqual(await tool('cluster.list', {}), listing);
  const clusters = clusterOperations.list.output.parse(listing.data).entries;
  assert.deepEqual(clusters.map(({ name }) => name).sort(), [
    'active',
    'remote',
  ]);
  assert.equal(
    clusters.find(({ name }) => name === 'remote')?.replicationEnabled,
    false,
  );
  const prepared = successSchema.parse(
    await web('plan.prepare', {
      request: {
        operation: 'cluster.remove',
        input: { clusterName: 'remote' },
      },
    }),
  );
  const plan = await verifyOperationPlan(prepared.data);
  assert.equal(
    plan.preconditions[0]?.revision,
    clusters.find(({ name }) => name === 'remote')?.id,
  );
  assert.ok(plan.preconditions[0]?.clusterId);
  const removed = await until(
    'remote cluster metadata cache refresh and removal',
    async () =>
      clusterEnvelope.parse(
        await tool('plan.apply', { plan, confirm: plan.digest }),
      ),
    (result) => {
      if (result.ok) return true;
      assert.equal(
        z.object({ error: z.object({ code: z.string() }) }).parse(result).error
          .code,
        'NOT_FOUND',
      );
      return false;
    },
  );
  assert.equal(removed.ok, true);
  const remaining = successSchema.parse(await web('cluster.list', {}));
  assert.deepEqual(
    clusterOperations.list.output
      .parse(remaining.data)
      .entries.map(({ name }) => name),
    ['active'],
  );
}

import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { checksumArtifact } from '../src/artifact-checksum.js';
import {
  verifyWorkerFleetPlan,
  workerFleetOperations,
} from '../src/worker-fleet.js';
import { createOperationExecutor } from '../src/server/execute.js';
import { installWorkerFleet } from '../src/server/worker-fleet.js';
import type { RequestContext } from '../src/server/authorization.js';

const queue = {
  kind: 'task-queue' as const,
  connectionId: 'connection',
  namespace: 'default',
  taskQueue: 'queue',
  taskType: 'workflow' as const,
};
const request: RequestContext = {
  scope: { connectionId: queue.connectionId, authorizationKey: 'test' },
  principal: 'operator',
  authorize: () => 'allowed',
};

function fleet() {
  let state = { fleetId: 'fleet-a', replicas: 1, revision: 'revision-1' };
  let changes = 0;
  const executor = createOperationExecutor(
    installWorkerFleet({
      planSigningKey: randomBytes(32),
      async read(target) {
        assert.deepEqual(target, queue);
        return state;
      },
      async apply({ queue: target, expected, replicas }) {
        assert.deepEqual(target, queue);
        assert.deepEqual(expected, {
          fleetId: state.fleetId,
          revision: state.revision,
        });
        changes += 1;
        state = { ...state, replicas, revision: 'revision-2' };
      },
    }),
  );
  const invoke = (operation: string, input: unknown, context = request) =>
    executor.execute(operation, input, context.scope, context);
  return {
    async prepare(replicas: number) {
      const result = await invoke('worker-fleet.prepare', {
        desired: { queue, replicas },
      });
      assert.equal(result.ok, true, JSON.stringify(result));
      return workerFleetOperations.prepare.output.parse(result.data);
    },
    apply(plan: unknown, confirm: string, context = request) {
      return invoke('worker-fleet.apply', { plan, confirm }, context);
    },
    replaceTarget() {
      state = { ...state, fleetId: 'fleet-b' };
    },
    get changes() {
      return changes;
    },
  };
}

test('a reviewed fleet change requires the exact digest and becomes stale after one apply', async () => {
  const adapter = fleet();
  const plan = await adapter.prepare(3);
  await assert.doesNotReject(verifyWorkerFleetPlan(plan));
  const invalid = await adapter.apply(plan, '0'.repeat(64));
  assert.equal(invalid.ok, false);
  assert.equal(adapter.changes, 0);
  const applied = await adapter.apply(plan, plan.digest);
  assert.equal(applied.ok, true);
  assert.equal(adapter.changes, 1);
  const stale = await adapter.apply(plan, plan.digest);
  assert.equal(stale.ok, false);
  assert.equal(stale.error.code, 'CONFLICT');
  assert.equal(adapter.changes, 1);
});

test('caller-computed checksums, different principals, and reassigned fleets cannot dispatch', async () => {
  const adapter = fleet();
  const plan = await adapter.prepare(3);
  const { digest: _digest, signature, ...original } = plan;
  const modified = { ...original, desired: { queue, replicas: 9 } };
  const digest = await checksumArtifact(modified);
  const forged = { ...modified, signature, digest };
  await assert.doesNotReject(verifyWorkerFleetPlan(forged));
  const rejected = await adapter.apply(forged, digest);
  assert.equal(rejected.ok, false);
  assert.equal(rejected.error.code, 'INVALID_INPUT');
  const denied = await adapter.apply(plan, plan.digest, {
    ...request,
    principal: 'other',
  });
  assert.equal(denied.ok, false);
  adapter.replaceTarget();
  const changed = await adapter.apply(plan, plan.digest);
  assert.equal(changed.ok, false);
  assert.equal(changed.error.code, 'CONFLICT');
  assert.equal(adapter.changes, 0);
});

test('an already satisfied plan never calls the mutating host adapter', async () => {
  const adapter = fleet();
  const plan = await adapter.prepare(1);
  const result = await adapter.apply(plan, plan.digest);
  assert.equal(result.ok, true);
  assert.equal(adapter.changes, 0);
});

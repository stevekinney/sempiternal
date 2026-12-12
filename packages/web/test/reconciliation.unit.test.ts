import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  reconcileObservation,
  sealReconciliationPlan,
  verifyReconciliationPlan,
  type ReconciliationDesired,
} from '../src/reconciliation.js';

const resource = {
  kind: 'connection' as const,
  connectionId: 'local',
};

test('reconciliation changes only explicitly set or cleared fields', () => {
  const desired: ReconciliationDesired = {
    type: 'search-attributes' as const,
    namespace: 'default',
    set: {},
    clear: ['OldLabel'],
  };
  const change = reconcileObservation(desired, {
    type: 'search-attributes',
    identity: { namespace: 'default' },
    values: { OldLabel: 'keyword', KeepLabel: 'text' },
    version: 'token-1',
    resource,
  });
  assert.deepEqual(change.before, {
    OldLabel: 'keyword',
    KeepLabel: 'text',
  });
  assert.deepEqual(change.after, { KeepLabel: 'text' });
  assert.equal(change.type, 'update');
});

test('reconciliation emits no-op changes without a write', () => {
  const desired = {
    type: 'nexus-endpoint' as const,
    endpointId: 'endpoint',
    set: { taskQueue: 'queue' },
    clear: [],
  };
  const change = reconcileObservation(desired, {
    type: 'nexus-endpoint',
    identity: { endpointId: 'endpoint' },
    values: { taskQueue: 'queue', description: 'retained' },
    resource,
  });
  assert.equal(change.type, 'noop');
  assert.deepEqual(change.after, {
    taskQueue: 'queue',
    description: 'retained',
  });
});

test('reconciliation plan verification detects tampering', async () => {
  const plan = await sealReconciliationPlan({
    version: 1,
    connectionId: 'local',
    desired: [
      {
        type: 'worker-deployment',
        namespace: 'default',
        deployment: 'workers',
        set: { manager: 'operator' },
        clear: [],
      },
    ],
    changes: [
      { type: 'update', resource, before: {}, after: { manager: 'operator' } },
    ],
    preparedAt: Date.now(),
    expiresAt: Date.now() + 300_000,
  });
  await assert.rejects(
    verifyReconciliationPlan({ ...plan, connectionId: 'other' }),
    /digest does not match/,
  );
});

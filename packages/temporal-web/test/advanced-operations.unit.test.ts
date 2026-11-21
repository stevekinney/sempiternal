import assert from 'node:assert/strict';
import test from 'node:test';
import { z } from 'zod';
import { advancedOperations } from '../src/advanced-operations.js';
import { defineOperation } from '../src/operation.js';
import {
  createOperationExecutor,
  installOperation,
} from '../src/server/execute.js';
import { installTrustedExtensions } from '../src/server/trusted-extensions.js';

const scope = { connectionId: 'local', authorizationKey: 'authorized' };
const operation = defineOperation({
  id: 'fixture-extension.inspect',
  family: 'extension',
  behavior: 'read',
  input: z.strictObject({ namespace: z.string() }),
  output: z.strictObject({ namespace: z.string() }),
  reference: ({ namespace }, { connectionId }) => ({
    kind: 'namespace',
    namespace,
    connectionId,
  }),
});
const manifest = {
  version: 1 as const,
  id: 'fixture-extension',
  namespace: 'default',
  revision: 'v1',
  operationIds: [operation.descriptor.id],
};

test('advanced RPC allowlist exposes only connection-scoped reads', () => {
  for (const entry of Object.values(advancedOperations)) {
    assert.equal(entry.descriptor.behavior, 'read');
    assert.deepEqual(entry.reference(entry.input.parse({}), scope), {
      kind: 'connection',
      connectionId: 'local',
    });
    assert.equal(
      entry.input.safeParse({ namespace: 'default' }).success,
      false,
    );
  }
});

test('extension manifest scope is enforced in addition to host grants', async () => {
  let reads = 0;
  const installed = installOperation(operation, async (input) => {
    reads++;
    return input;
  });
  assert.throws(
    () =>
      installTrustedExtensions([
        {
          manifest: { ...manifest, operationIds: ['unrelated.inspect'] },
          operations: [installed],
        },
      ]),
    /do not match the manifest/,
  );
  const executor = createOperationExecutor(
    installTrustedExtensions([{ manifest, operations: [installed] }]),
  );
  const request = {
    principal: 'operator',
    scope,
    authorize: () => 'allowed' as const,
  };
  const wrong = await executor.execute(
    operation.descriptor.id,
    { namespace: 'other' },
    scope,
    request,
  );
  assert.equal(wrong.ok, false);
  assert.equal(wrong.error.code, 'FORBIDDEN');
  assert.equal(reads, 0);
  const right = await executor.execute(
    operation.descriptor.id,
    { namespace: 'default' },
    scope,
    request,
  );
  assert.equal(right.ok, true);
  assert.equal(reads, 1);
});

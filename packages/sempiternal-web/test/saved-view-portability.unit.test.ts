import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  savedViewOperations,
  sealSavedViewBundle,
} from '../src/saved-views.js';
import { createOperationExecutor } from '../src/server/execute.js';
import { installSavedViews } from '../src/server/saved-views.js';

test('portable import remaps namespace and competing imports never overwrite an existing view', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sempiternal-views-'));
  try {
    const scope = { connectionId: 'local', authorizationKey: 'test' };
    const request = {
      scope,
      principal: 'operator',
      authorize: () => 'allowed' as const,
    };
    const executor = createOperationExecutor(
      installSavedViews(directory, async () => {
        throw new Error('Copying a saved view must not invoke Temporal');
      }),
    );
    const view = {
      name: 'orders',
      preset: {
        version: 1 as const,
        criteria: { namespace: 'source', query: 'WorkflowType = "Orders"' },
      },
    };
    const bundle = await sealSavedViewBundle({
      version: 1,
      mode: 'saved-views',
      sourceNamespace: 'source',
      project: 'orders',
      views: [view],
    });
    const input = { namespace: 'destination', bundle };
    const results = await Promise.all(
      [1, 2].map(() => executor.execute('view.import', input, scope, request)),
    );
    const outputs = results.map((result) => {
      assert.equal(result.ok, true, JSON.stringify(result));
      return savedViewOperations.import.output.parse(result.data);
    });
    assert.deepEqual(
      outputs.flatMap(({ imported }) => imported),
      ['orders'],
    );
    assert.deepEqual(
      outputs.flatMap(({ skipped }) => skipped),
      ['orders'],
    );
    const exported = await executor.execute(
      'view.export',
      { namespace: 'destination', project: 'orders' },
      scope,
      request,
    );
    assert.equal(exported.ok, true, JSON.stringify(exported));
    assert.deepEqual(
      savedViewOperations.export.output.parse(exported.data).views[0]?.preset
        .criteria,
      {
        namespace: 'destination',
        query: view.preset.criteria.query,
      },
    );
    const tampered = { ...bundle, project: 'other' };
    const rejected = await executor.execute(
      'view.import',
      { namespace: 'destination', bundle: tampered },
      scope,
      request,
    );
    assert.equal(rejected.ok, false);
    assert.equal(rejected.error.code, 'INVALID_INPUT');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

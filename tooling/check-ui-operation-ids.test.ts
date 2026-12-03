import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  findOperationIdProblems,
  loadOperationIds,
} from './check-ui-operation-ids.ts';

const ids = new Set([
  'workflow.count',
  'workflow.request-cancellation',
  'plan.prepare',
  'namespace.register',
  'application.describe',
]);
const excluded = new Set(['namespace.register']);

test('accepts known ids, ignores unrelated strings and file names', () => {
  assert.deepEqual(
    findOperationIdProblems(
      "const a = 'workflow.count'; const b = `plan.prepare`;",
      ids,
      excluded,
    ),
    [],
  );
  assert.deepEqual(
    findOperationIdProblems(
      "import x from './plan-review.svelte'; const y = 'workflow.svelte'; const z = 'node:fs'; const w = 'a.b';",
      ids,
      excluded,
    ),
    [],
  );
});

test('rejects an id that does not exist, such as the prototype name workflow.cancel', () => {
  assert.deepEqual(
    findOperationIdProblems("call('workflow.cancel')", ids, excluded),
    ['workflow.cancel is not a gateway operation id'],
  );
});

test('rejects an excluded operation', () => {
  assert.match(
    findOperationIdProblems("call('namespace.register')", ids, excluded).join(),
    /excluded from the UI scope/,
  );
});

test('loads the catalog ids, including application.describe, and finds the clean tree clean', async () => {
  const known = await loadOperationIds();
  assert.ok(known.has('application.describe'));
  assert.ok(known.has('workflow.request-cancellation'));
  assert.ok(!known.has('workflow.cancel'));
  assert.equal(
    spawnSync(process.execPath, [
      join(import.meta.dirname, 'check-ui-operation-ids.ts'),
    ]).status,
    0,
  );
});

test('exits non-zero on a scratch source containing workflow.cancel', () => {
  const directory = mkdtempSync(join(tmpdir(), 'operation-ids-'));
  try {
    writeFileSync(
      join(directory, 'page.ts'),
      "export const operation = 'workflow.cancel';\n",
    );
    const result = spawnSync(
      process.execPath,
      [join(import.meta.dirname, 'check-ui-operation-ids.ts'), directory],
      { encoding: 'utf8' },
    );
    assert.equal(result.status, 1);
    assert.match(
      result.stderr,
      /workflow\.cancel is not a gateway operation id/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

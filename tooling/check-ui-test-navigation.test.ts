import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  findDirectNavigation,
  findSmoothScroll,
} from './check-ui-test-navigation.ts';

test('finds direct goto and reload calls', () => {
  assert.deepEqual(
    findDirectNavigation("await page.goto('/a');\nawait page.reload();"),
    ['page.goto', 'page.reload'],
  );
});

test('accepts the hydration helpers', () => {
  assert.deepEqual(
    findDirectNavigation("await visit(page, '/a');\nawait reload(page);"),
    [],
  );
});

test('exits 1 on a spec that navigates directly and 0 once it uses the helper', () => {
  const directory = mkdtempSync(join(tmpdir(), 'navigation-'));
  try {
    mkdirSync(join(directory, 'stubbed'));
    const spec = join(directory, 'stubbed/example.spec.ts');
    const script = join(import.meta.dirname, 'check-ui-test-navigation.ts');
    writeFileSync(spec, "await page.goto('/connections');\n");
    assert.equal(spawnSync(process.execPath, [script, directory]).status, 1);
    writeFileSync(spec, "await visit(page, '/connections');\n");
    assert.equal(spawnSync(process.execPath, [script, directory]).status, 0);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('finds a document scroll that glides and accepts an instant one', () => {
  assert.deepEqual(findSmoothScroll('window.scrollTo(0, 0);'), [
    'window.scrollTo',
  ]);
  assert.deepEqual(
    findSmoothScroll("element.scrollIntoView({ block: 'center' });"),
    ['scrollIntoView without behavior: instant'],
  );
  assert.deepEqual(
    findSmoothScroll(
      "element.scrollIntoView({ block: 'center', behavior: 'instant' });",
    ),
    [],
  );
  assert.deepEqual(findSmoothScroll("await scrollPage(page, 'top');"), []);
});

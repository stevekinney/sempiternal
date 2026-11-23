import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkRoutes } from './check-ui-routes.ts';

const manifest = {
  routes: [
    { id: 'connections', pattern: '/connections', kitPage: true },
    {
      id: 'schedules',
      pattern: '/connections/:connectionId/schedules/:scheduleId',
      listPattern: '/connections/:connectionId/schedules',
      kitPage: true,
    },
    { id: 'design', pattern: '', kitPage: false },
  ],
};

function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'routes-'));
  mkdirSync(join(root, 'packages/temporal-ui/src/pages'), { recursive: true });
  writeFileSync(
    join(root, 'packages/temporal-ui/route-manifest.json'),
    JSON.stringify(manifest),
  );
  mkdirSync(join(root, 'applications/temporal-ui/src/routes/[...unbuilt]'), {
    recursive: true,
  });
  writeFileSync(
    join(root, 'applications/temporal-ui/src/routes/[...unbuilt]/+page.svelte'),
    '',
  );
  return root;
}
const page = (root: string, path: string) => {
  mkdirSync(join(root, 'applications/temporal-ui/src/routes', path), {
    recursive: true,
  });
  writeFileSync(
    join(root, 'applications/temporal-ui/src/routes', path, '+page.svelte'),
    '',
  );
};
const built = (root: string, id: string) => {
  mkdirSync(join(root, 'packages/temporal-ui/src/pages', id), {
    recursive: true,
  });
  writeFileSync(
    join(root, 'packages/temporal-ui/src/pages', id, 'index.ts'),
    '',
  );
};

test('passes when nothing is built and only the catch-all exists', () => {
  const root = fixture();
  try {
    assert.deepEqual(checkRoutes(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails when a built page has no route at its pattern or its list pattern', () => {
  const root = fixture();
  try {
    built(root, 'schedules');
    page(root, 'connections/[connectionId]/schedules/[scheduleId]');
    assert.match(
      checkRoutes(root).join('\n'),
      /schedules is built but has no \+page.svelte at src\/routes\/connections\/\[connectionId\]\/schedules$/m,
    );
    page(root, 'connections/[connectionId]/schedules');
    assert.deepEqual(checkRoutes(root), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails when a route file exists for an id the manifest does not know', () => {
  const root = fixture();
  try {
    page(root, 'nowhere');
    assert.match(
      checkRoutes(root).join('\n'),
      /src\/routes\/nowhere has a \+page.svelte for an id the manifest does not know/,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('the real tree passes', () => {
  assert.deepEqual(checkRoutes(join(import.meta.dirname, '..')), []);
});

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { checkDesignAudit } from './check-design-audit.ts';
import { rowIdsFor, slugOf } from './ui-design-rows.ts';

const route = {
  id: 'demo',
  shipped: true,
  states: ['The run is still open'],
  codedStates: [{ id: 'extra-state', text: 'Extra' }],
};

function fixture(
  options: { mapping?: Record<string, unknown>; spec?: string } = {},
): string {
  const root = mkdtempSync(join(tmpdir(), 'audit-'));
  mkdirSync(join(root, 'packages/components'), { recursive: true });
  writeFileSync(
    join(root, 'packages/components/route-manifest.json'),
    JSON.stringify({ routes: [route] }),
  );
  writeFileSync(
    join(root, 'packages/components/accepted-departures.json'),
    JSON.stringify({ departures: [{ id: 'known-departure' }] }),
  );
  mkdirSync(join(root, 'applications/temporal-ui/tests/design-audit'), {
    recursive: true,
  });
  mkdirSync(join(root, 'applications/temporal-ui/tests/stubbed'), {
    recursive: true,
  });
  if (options.mapping)
    writeFileSync(
      join(root, 'applications/temporal-ui/tests/design-audit/demo.json'),
      JSON.stringify({ rows: options.mapping }),
    );
  writeFileSync(
    join(root, 'applications/temporal-ui/tests/stubbed/demo.spec.ts'),
    options.spec ?? "test('[demo] shows the layout', () => {});",
  );
  return root;
}

test('rows are one layout row plus one per state and coded state', () => {
  assert.deepEqual(rowIdsFor(route), [
    'demo#layout',
    `demo#${slugOf('The run is still open')}`,
    'demo#extra-state',
  ]);
});

test('routes none always passes', () => {
  const root = fixture();
  try {
    assert.deepEqual(checkDesignAudit(root, 'none'), []);
    assert.equal(
      spawnSync(process.execPath, [
        join(import.meta.dirname, 'check-design-audit.ts'),
        '--routes',
        'none',
      ]).status,
      0,
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails an unmapped design row', () => {
  const root = fixture({
    mapping: { 'demo#layout': { test: '[demo] shows the layout' } },
  });
  try {
    const problems = checkDesignAudit(root, 'demo').join('\n');
    assert.match(problems, /demo#extra-state is not mapped/);
    assert.match(problems, /demo#the-run-is-still-open is not mapped/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('fails a mapped title that appears in no spec file, and a departure that is not accepted', () => {
  const mapping = {
    'demo#layout': { test: '[demo] a title no spec has' },
    [`demo#${slugOf('The run is still open')}`]: { departure: 'not-accepted' },
    'demo#extra-state': { departure: 'known-departure' },
  };
  const root = fixture({ mapping });
  try {
    const problems = checkDesignAudit(root, 'demo').join('\n');
    assert.match(problems, /appears in no spec file/);
    assert.match(
      problems,
      /not-accepted, which is not in accepted-departures.json/,
    );
    assert.doesNotMatch(problems, /extra-state/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('passes when every row maps to an existing test or an accepted departure', () => {
  const root = fixture({
    mapping: {
      'demo#layout': { test: '[demo] shows the layout' },
      [`demo#${slugOf('The run is still open')}`]: {
        test: '[demo] shows the layout',
      },
      'demo#extra-state': { departure: 'known-departure' },
    },
  });
  try {
    assert.deepEqual(checkDesignAudit(root, 'demo'), []);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('routes all selects every shipped route, so an unmapped row anywhere fails', () => {
  const root = fixture({
    mapping: { 'demo#layout': { test: '[demo] shows the layout' } },
  });
  try {
    assert.deepEqual(
      checkDesignAudit(root, 'all'),
      checkDesignAudit(root, 'demo'),
    );
    assert.match(checkDesignAudit(root, 'all').join('\n'), /extra-state/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

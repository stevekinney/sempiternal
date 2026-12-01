import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { findResidue, residuePatterns } from './check-ui-residue.ts';

// One positive and one negative case for every exact pattern.
const cases: Record<string, { positive: string; negative: string }> = {
  'sample identifier': {
    positive: 'const rows = sampleRuns;',
    negative:
      'const sampler = 1; // a sample of rows; the contract field is { sampleIntervalMs: 0 }',
  },
  'prototype data file': {
    positive: "import x from './data.json'",
    // SvelteKit's own client data request ends in `/__data.json`; it is not a prototype file.
    negative: "path.endsWith('/__data.json')",
  },
  'route notes': {
    positive: "import n from './route-notes.svelte'",
    negative: 'const notes = routeNotes;',
  },
  'domain sample word': {
    positive: "message: 'Card declined',",
    negative: "message: 'Message',",
  },
  'hash deep link builder': {
    positive: 'const href = deepLink(id);',
    negative: 'const href = buildLink(id);',
  },
  'uncaptured run': {
    positive: '<UncapturedRun />',
    negative: 'const captured = run;',
  },
  'chain workflow id': {
    positive: 'let chainWorkflowId = "x";',
    negative: 'let workflowId = "x";',
  },
  'run choices': {
    positive: 'const runChoices = [];',
    negative: 'const choices = [];',
  },
  'reset run id': {
    positive: 'const resetRunId = "x";',
    negative: 'const resetPointId = "x";',
  },
  'location hash': {
    positive: 'const hash = location.hash;',
    negative: 'const hash = url.hash;',
  },
  'host policy': {
    positive: 'const hostPolicy = $state({});',
    negative: 'const policy = "plan-only";',
  },
  'design notes literal': {
    positive: "const key = 'design-notes';",
    negative: 'const key = "design-note";',
  },
  'example or scenario control label': {
    positive: '<Toggle label="Example: the host has views" />',
    negative: '<Toggle label="Examples of views" />',
  },
  'description ending in Example.': {
    positive: 'const text = "Nothing was started. Example.";',
    negative: 'const text = "See the Example. file";',
  },
  'sample-only parameter read': {
    positive: "const value = search.get('scenario');",
    negative: "const value = search.get('query');",
  },
  'sample-only parameter set': {
    positive: "setSearch({ outcome: 'ok' });",
    negative: "setSearch({ query: 'x' });",
  },
  'sample-only query string': {
    positive: "const href = '/runs?policy=plan-only';",
    negative: "const href = '/runs?query=x'; // form sources",
  },
  'sample-only route parameter': {
    positive: 'const kind = deepLink.parameters.source;',
    negative: 'const kind = parameters.sourceFile;',
  },
};

test('every exact pattern has a positive and a negative case', () => {
  assert.deepEqual(
    new Set(Object.keys(cases)),
    new Set(residuePatterns.map(({ name }) => name)),
  );
});

for (const [name, { positive, negative }] of Object.entries(cases)) {
  test(`${name}: matches residue and leaves ordinary code alone`, () => {
    assert.ok(
      findResidue(positive).includes(name),
      `expected ${name} in: ${positive}`,
    );
    assert.ok(
      !findResidue(negative).includes(name),
      `did not expect ${name} in: ${negative}`,
    );
  });
}

test('bare words such as form sources, default and local are never banned', () => {
  assert.deepEqual(
    findResidue(
      '// The form sources are listed. Use namespace default on profile local.',
    ),
    [],
  );
  assert.deepEqual(
    findResidue(
      "const store = window.localStorage; const namespace = 'default';",
    ),
    [],
  );
});

test('the script exits non-zero on a scratch file containing sampleRuns, and zero on the clean tree', () => {
  const directory = mkdtempSync(join(tmpdir(), 'residue-'));
  try {
    mkdirSync(join(directory, 'src'));
    writeFileSync(
      join(directory, 'src/page.ts'),
      'export const rows = sampleRuns;\n',
    );
    const dirty = spawnSync(
      process.execPath,
      [
        join(import.meta.dirname, 'check-ui-residue.ts'),
        join(directory, 'src'),
      ],
      { encoding: 'utf8' },
    );
    assert.equal(dirty.status, 1);
    assert.match(dirty.stderr, /sample identifier/);
    execFileSync(
      process.execPath,
      [join(import.meta.dirname, 'check-ui-residue.ts')],
      { encoding: 'utf8' },
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('the prototype reset run constant is residue, and the server field named as a key is not', () => {
  assert.deepEqual(findResidue('const x = resetRunId;'), ['reset run id']);
  assert.deepEqual(findResidue('z.looseObject({ resetRunId: text })'), []);
});

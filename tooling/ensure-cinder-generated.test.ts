import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  defaultCinderDirectory,
  ensureCinderGenerated,
  metadataOutputs,
  staleOutputs,
  tokenOutputs,
  unresolvedTsconfigExtends,
  typeOutputs,
} from './ensure-cinder-generated.ts';

function fakeCinder(): string {
  const directory = mkdtempSync(join(tmpdir(), 'cinder-fake-'));
  for (const path of [
    ...tokenOutputs,
    ...metadataOutputs,
    ...typeOutputs,
    'src/index.ts',
  ]) {
    mkdirSync(join(directory, path, '..'), { recursive: true });
    writeFileSync(join(directory, path), '');
  }
  const past = new Date(Date.now() - 60_000);
  for (const path of [...tokenOutputs, ...metadataOutputs, ...typeOutputs])
    utimesSync(join(directory, path), past, past);
  utimesSync(
    join(directory, 'src/index.ts'),
    new Date(Date.now() - 120_000),
    new Date(Date.now() - 120_000),
  );
  return directory;
}

test('reports nothing when every output exists and is newer than the entry point', () => {
  const directory = fakeCinder();
  try {
    assert.deepEqual(staleOutputs(directory), []);
    const calls: string[] = [];
    assert.equal(
      ensureCinderGenerated(directory, (script) => (calls.push(script), 0)),
      0,
    );
    assert.deepEqual(calls, []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('runs the narrowest script for a missing token output, and types when they are older than the entry', () => {
  const directory = fakeCinder();
  try {
    rmSync(join(directory, 'src/styles/tokens-base.css'));
    const entry = new Date(Date.now() + 60_000);
    utimesSync(join(directory, 'src/index.ts'), entry, entry);
    assert.deepEqual(
      staleOutputs(directory).map((item) => item.script),
      ['tokens:seed', 'types'],
    );
    const calls: string[] = [];
    assert.equal(
      ensureCinderGenerated(directory, (script) => (calls.push(script), 0)),
      0,
    );
    assert.deepEqual(calls, ['tokens:seed', 'types']);
    assert.equal(
      ensureCinderGenerated(directory, () => 3),
      3,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('runs tokens:seed when a token JSON that Cinder imports is missing', () => {
  for (const path of [
    'src/tokens/index.json',
    'src/tokens/resolved/light.json',
    'src/tokens/resolved/dark-reduced-motion.json',
  ]) {
    assert.ok(tokenOutputs.includes(path), `${path} is a token output`);
    const directory = fakeCinder();
    try {
      rmSync(join(directory, path));
      assert.deepEqual(
        staleOutputs(directory).map((item) => item.script),
        ['tokens:seed'],
      );
      const calls: string[] = [];
      assert.equal(
        ensureCinderGenerated(directory, (script) => (calls.push(script), 0)),
        0,
      );
      assert.deepEqual(calls, ['tokens:seed']);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
});

test('runs tokens:seed when a token source is newer than the generated token CSS', () => {
  const directory = fakeCinder();
  try {
    const source = join(directory, 'src/tokens/themes/light.tokens.json');
    mkdirSync(join(source, '..'), { recursive: true });
    writeFileSync(source, '{}');
    // The generated CSS is a minute old and the source was just written: the canvas colour changed.
    assert.deepEqual(
      staleOutputs(directory).map((item) => item.script),
      ['tokens:seed'],
    );
    const calls: string[] = [];
    assert.equal(
      ensureCinderGenerated(directory, (script) => (calls.push(script), 0)),
      0,
    );
    assert.deepEqual(calls, ['tokens:seed']);
    // A source older than the generated CSS is fresh.
    const old = new Date(Date.now() - 120_000);
    utimesSync(source, old, old);
    assert.deepEqual(staleOutputs(directory), []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('runs the install when a Cinder tsconfig extends a package whose workspace link is dangling', () => {
  const directory = fakeCinder();
  try {
    writeFileSync(
      join(directory, 'tsconfig.json'),
      JSON.stringify({ extends: '@scope/configuration/browser.json' }),
    );
    assert.equal(
      unresolvedTsconfigExtends(directory),
      '@scope/configuration/browser.json',
    );
    mkdirSync(join(directory, 'node_modules/@scope'), { recursive: true });
    symlinkSync(
      join(directory, 'moved-away'),
      join(directory, 'node_modules/@scope/configuration'),
    );
    assert.deepEqual(
      staleOutputs(directory).map((item) => item.script),
      ['install'],
    );
    const calls: string[] = [];
    assert.equal(
      ensureCinderGenerated(directory, (script) => (calls.push(script), 0)),
      0,
    );
    assert.deepEqual(calls, ['install']);
    rmSync(join(directory, 'node_modules/@scope/configuration'));
    mkdirSync(join(directory, 'node_modules/@scope/configuration'));
    writeFileSync(
      join(directory, 'node_modules/@scope/configuration/browser.json'),
      '{}',
    );
    assert.equal(unresolvedTsconfigExtends(directory), undefined);
    assert.deepEqual(staleOutputs(directory), []);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('fails with an actionable message when Cinder is not where the workspace links it', () => {
  assert.equal(ensureCinderGenerated(join(tmpdir(), 'no-such-cinder')), 1);
});

// Regenerates a deleted output inside a scratch copy of Cinder. Only the narrow token script runs, so
// the repository-level tooling that `metadata` shells out to never writes into the real checkout, and
// the test proves the real checkout's output was not rewritten.
test(
  'regenerates tokens-base.css in a scratch copy of Cinder',
  { timeout: 300_000 },
  () => {
    const scratch = mkdtempSync(join(tmpdir(), 'cinder-copy-'));
    const real = join(defaultCinderDirectory, 'src/styles/tokens-base.css');
    const realModified = statSync(real).mtimeMs;
    try {
      const repository = join(defaultCinderDirectory, '../..');
      const copy = join(scratch, 'components/cinder');
      mkdirSync(copy, { recursive: true });
      for (const entry of readdirSync(repository)) {
        if (entry !== 'components')
          symlinkSync(join(repository, entry), join(scratch, entry));
      }
      for (const entry of readdirSync(join(repository, 'components'))) {
        if (entry !== 'cinder')
          symlinkSync(
            join(repository, 'components', entry),
            join(scratch, 'components', entry),
          );
      }
      for (const entry of readdirSync(defaultCinderDirectory)) {
        const source = join(defaultCinderDirectory, entry);
        if (entry === 'node_modules') symlinkSync(source, join(copy, entry));
        else if (!['coverage', 'test-output', 'tmp'].includes(entry))
          cpSync(source, join(copy, entry), {
            recursive: true,
            preserveTimestamps: true,
          });
      }
      const target = join(copy, 'src/styles/tokens-base.css');
      rmSync(target, { force: true });
      assert.equal(existsSync(target), false);
      assert.deepEqual(
        staleOutputs(copy).map((item) => item.script),
        ['tokens:seed'],
      );
      assert.equal(ensureCinderGenerated(copy), 0);
      assert.equal(existsSync(target), true);
      assert.deepEqual(staleOutputs(copy), []);
      assert.equal(
        statSync(real).mtimeMs,
        realModified,
        'the real Cinder checkout was rewritten',
      );
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  },
);

import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import {
  ensureBuilt,
  missingBuildOutputs,
  requiredBuildOutputs,
} from './ensure-built.ts';

const outputs = ['packages/a/dist/index.js', 'packages/b/dist/host.js'];

function emptyTree(): string {
  return mkdtempSync(join(tmpdir(), 'ensure-built-'));
}

function produce(directory: string) {
  for (const output of outputs) {
    mkdirSync(dirname(join(directory, output)), { recursive: true });
    writeFileSync(join(directory, output), '');
  }
}

test('a tree with no dist folder reports every output as missing and is built once', () => {
  const directory = emptyTree();
  assert.deepEqual(missingBuildOutputs(directory, outputs), outputs);
  let builds = 0;
  const missing = ensureBuilt(
    directory,
    () => {
      builds += 1;
      produce(directory);
      return 0;
    },
    outputs,
  );
  assert.deepEqual(missing, outputs);
  assert.equal(builds, 1);
  assert.deepEqual(missingBuildOutputs(directory, outputs), []);
});

test('a tree that has its outputs is never rebuilt', () => {
  const directory = emptyTree();
  produce(directory);
  assert.deepEqual(
    ensureBuilt(
      directory,
      () => assert.fail('a present build output must not be rebuilt'),
      outputs,
    ),
    [],
  );
});

test('a failed build, or a build that leaves an output missing, fails loudly', () => {
  assert.throws(
    () => ensureBuilt(emptyTree(), () => 1, outputs),
    /build failed/,
  );
  assert.throws(
    () => ensureBuilt(emptyTree(), () => 0, outputs),
    /did not produce/,
  );
});

// The cold-start gap itself: a script or test that imports a package's `dist` fails with
// ERR_MODULE_NOT_FOUND on a clean checkout unless the root script that runs it builds first. Every
// tooling file that reads `packages/*/dist` must have its output listed here, and the three root
// scripts that run those files must run `ensure-built.ts` before anything else.
test('every build output the tooling imports is ensured, and every script that runs it ensures first', () => {
  const directory = import.meta.dirname;
  const imported = new Set<string>();
  for (const file of readdirSync(directory).filter((name) =>
    name.endsWith('.ts'),
  )) {
    if (
      file === 'ensure-built.ts' ||
      file === 'ensure-built.test.ts' ||
      !/^(check-|generate-operator-reference)/.test(file)
    )
      continue;
    const source = readFileSync(join(directory, file), 'utf8');
    for (const match of source.matchAll(
      /packages\/[a-z-]+\/dist\/[A-Za-z0-9./-]+\.js/g,
    ))
      imported.add(match[0]);
  }
  assert.notEqual(imported.size, 0);
  for (const path of imported)
    assert.ok(
      requiredBuildOutputs.includes(path),
      `${path} is imported by a tooling script but not listed in requiredBuildOutputs`,
    );
  const scripts = JSON.parse(
    readFileSync(join(directory, '..', 'package.json'), 'utf8'),
  ).scripts as Record<string, string>;
  for (const name of ['check:ui', 'reference:check', 'test:unit'])
    assert.match(
      scripts[name] ?? '',
      /^node tooling\/ensure-built\.ts && /,
      `${name} must start with node tooling/ensure-built.ts`,
    );
});

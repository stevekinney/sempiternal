import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  installCommand,
  manifestProblem,
  nodeVersionWarning,
} from './bootstrap.ts';

const repository = join(import.meta.dirname, '../..');

test('this repository is a checkout the bootstrap accepts', () => {
  assert.equal(manifestProblem(repository), undefined);
});

test('another repository and a directory with no manifest are refused', () => {
  const other = mkdtempSync(join(tmpdir(), 'worktree-bootstrap-'));
  assert.match(manifestProblem(other) ?? '', /could not read/);
  writeFileSync(join(other, 'package.json'), '{"name":"something-else"}');
  assert.match(manifestProblem(other) ?? '', /names "something-else"/);
});

test('the install is the frozen install of the package manager the manifest pins', () => {
  const manifest = JSON.parse(
    readFileSync(join(repository, 'package.json'), 'utf8'),
  ) as { packageManager: string };
  assert.equal(manifest.packageManager.split('@')[0], installCommand[0]);
  assert.deepEqual(installCommand.slice(1), ['install', '--frozen-lockfile']);
  assert.equal(existsSync(join(repository, 'pnpm-lock.yaml')), true);
});

test('a Node.js other than the pinned one is named, and the pinned one is not', () => {
  const pinned = readFileSync(join(repository, '.node-version'), 'utf8').trim();
  assert.equal(nodeVersionWarning(repository, pinned), undefined);
  assert.match(
    nodeVersionWarning(repository, '1.2.3') ?? '',
    new RegExp(`Node.js 1.2.3; .node-version pins ${pinned}`),
  );
  assert.equal(nodeVersionWarning(tmpdir(), '1.2.3'), undefined);
});

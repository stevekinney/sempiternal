import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { compareManifests } from './snapshot-prototype-routes.ts';
import {
  checkPrototype,
  digestSource,
  loadReference,
} from './prototype-reference.ts';

function prototype(routes: string): string {
  const directory = mkdtempSync(join(tmpdir(), 'prototype-'));
  mkdirSync(join(directory, 'src'));
  writeFileSync(join(directory, 'src/routes.ts'), routes);
  return directory;
}

test('the pinned reference names version 30.1, a location and a digest', () => {
  const reference = loadReference();
  assert.equal(reference.version, '30.1');
  assert.deepEqual(reference.earlierVersions, ['29.3']);
  assert.notEqual(reference.directory, '');
  assert.match(reference.sourceDigest, /^[0-9a-f]{64}$/);
});

// The frozen prototype source is committed in the repository, so the pin is durable: its location
// is inside the repository and its digest is the pinned one, with no temporary directory involved.
test('the pinned prototype is committed in the repository and matches its digest', () => {
  const reference = loadReference();
  assert.ok(
    reference.directory.startsWith(join(import.meta.dirname, '..')),
    `${reference.directory} is not inside the repository`,
  );
  assert.deepEqual(checkPrototype(reference.directory, reference), []);
});

test('a prototype whose source changed is refused, naming the pinned version', () => {
  const directory = prototype('export const routes = [];');
  try {
    const reference = {
      version: '29.3',
      directory,
      sourceDigest: digestSource(directory),
    };
    assert.deepEqual(checkPrototype(directory, reference), []);
    writeFileSync(join(directory, 'src/routes.ts'), 'export const routes = 1;');
    assert.match(
      checkPrototype(directory, reference).join('\n'),
      /is not prototype version 29\.3/,
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('a missing prototype says where to correct the location', () => {
  assert.match(
    checkPrototype(join(tmpdir(), 'no-such-prototype'), loadReference()).join(
      '\n',
    ),
    /tooling\/prototype-reference\.json/,
  );
});

test('a manifest taken from another version fails the comparison', () => {
  const routes = { routes: [] };
  assert.match(
    compareManifests(
      { ...routes, prototypeVersion: '28' },
      { ...routes, prototypeVersion: '29.3' },
    ).join('\n'),
    /prototype version 28, and the approved design is prototype version 29\.3/,
  );
  assert.deepEqual(
    compareManifests(
      { ...routes, prototypeVersion: '29.3' },
      { ...routes, prototypeVersion: '29.3' },
    ),
    [],
  );
});

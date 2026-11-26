import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildInPlace } from './build-in-place.ts';

function inPackage(body: (folder: string) => void): void {
  const folder = mkdtempSync(join(tmpdir(), 'build-in-place-'));
  const original = process.cwd();
  process.chdir(folder);
  try {
    body(folder);
  } finally {
    process.chdir(original);
  }
}

test('the previous output stays readable for the whole build and is replaced only at the end', () => {
  inPackage((folder) => {
    mkdirSync(join(folder, 'dist'));
    writeFileSync(join(folder, 'dist', 'index.js'), 'old');
    writeFileSync(join(folder, 'dist', 'stale.js'), 'stale');

    const status = buildInPlace('dist', ['emit', '{output}'], ([, output]) => {
      // While the build runs, the old output is still there in full.
      assert.equal(
        readFileSync(join(folder, 'dist', 'index.js'), 'utf8'),
        'old',
      );
      mkdirSync(output!);
      writeFileSync(join(output!, 'index.js'), 'new');
      return 0;
    });

    assert.equal(status, 0);
    assert.equal(readFileSync(join(folder, 'dist', 'index.js'), 'utf8'), 'new');
    assert.equal(
      existsSync(join(folder, 'dist', 'stale.js')),
      false,
      'stale files from the old output are gone',
    );
    assert.deepEqual(
      readdirSync(folder),
      ['dist'],
      'no staging folder is left behind',
    );
  });
});

test('a failed build keeps the previous output and returns the failing status', () => {
  inPackage((folder) => {
    mkdirSync(join(folder, 'dist'));
    writeFileSync(join(folder, 'dist', 'index.js'), 'old');

    const status = buildInPlace('dist', ['emit', '{output}'], ([, output]) => {
      mkdirSync(output!);
      writeFileSync(join(output!, 'index.js'), 'half');
      return 2;
    });

    assert.equal(status, 2);
    assert.equal(readFileSync(join(folder, 'dist', 'index.js'), 'utf8'), 'old');
    assert.deepEqual(readdirSync(folder), ['dist']);
  });
});

test('a first build with no previous output still lands in place', () => {
  inPackage((folder) => {
    const status = buildInPlace('dist', ['emit', '{output}'], ([, output]) => {
      mkdirSync(output!);
      writeFileSync(join(output!, 'index.js'), 'new');
      return 0;
    });

    assert.equal(status, 0);
    assert.equal(readFileSync(join(folder, 'dist', 'index.js'), 'utf8'), 'new');
  });
});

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
import { buildInPlace, workEnvironmentVariable } from './build-in-place.ts';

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

test('the command gets a working folder of its own, apart from the staging folder, and it is removed afterwards', () => {
  inPackage((folder) => {
    let seen: string | undefined;
    const status = buildInPlace(
      'dist',
      ['emit', '{output}'],
      ([, output], environment) => {
        seen = environment[workEnvironmentVariable];
        assert.ok(seen !== undefined, 'the working folder is named');
        assert.notEqual(seen, output);
        mkdirSync(join(seen, '__package__'), { recursive: true });
        mkdirSync(output!);
        writeFileSync(join(output!, 'index.js'), 'new');
        return 0;
      },
    );
    assert.equal(status, 0);
    assert.equal(existsSync(seen!), false, 'the working folder is removed');
    assert.deepEqual(readdirSync(folder), ['dist']);
  });
});

test('the working folder is removed after a failed build too', () => {
  inPackage((folder) => {
    let seen: string | undefined;
    const status = buildInPlace(
      'dist',
      ['emit', '{output}'],
      (_, environment) => {
        seen = environment[workEnvironmentVariable];
        mkdirSync(seen!, { recursive: true });
        return 3;
      },
    );
    assert.equal(status, 3);
    assert.equal(existsSync(seen!), false);
    assert.deepEqual(readdirSync(folder), []);
  });
});

test("the kit's svelte-package scratch folder follows the build's working folder, and the dev watcher keeps the default", async () => {
  const configuration = new URL(
    '../packages/components/svelte.config.ts',
    import.meta.url,
  );
  const previous = process.env[workEnvironmentVariable];
  try {
    process.env[workEnvironmentVariable] = '/tmp/a-build-work-folder';
    const building = (await import(`${configuration.href}?building`)) as {
      default: { outDir?: string };
    };
    assert.equal(building.default.outDir, '/tmp/a-build-work-folder');
    delete process.env[workEnvironmentVariable];
    const watching = (await import(`${configuration.href}?watching`)) as {
      default: { outDir?: string };
    };
    assert.equal(watching.default.outDir, undefined);
  } finally {
    if (previous === undefined) delete process.env[workEnvironmentVariable];
    else process.env[workEnvironmentVariable] = previous;
  }
});

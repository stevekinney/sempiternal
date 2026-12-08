import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./release-npm.ts', import.meta.url));
const { version } = JSON.parse(
  readFileSync(
    new URL('../packages/temporal-web/package.json', import.meta.url),
    'utf8',
  ),
) as { version: string };
const packages = [
  'temporal-server-linux-x64',
  'temporal-server-linux-arm64',
  'temporal-server-darwin-x64',
  'temporal-server-darwin-arm64',
  'temporal-web',
  'temporal-mcp',
  'temporal-cli',
];

function runRelease(
  options: { publish?: boolean; wrongPackage?: boolean } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), 'release-npm-test-'));
  const manifest = join(directory, 'package', 'package.json');
  const registry = join(directory, 'registry.mjs');
  const log = join(directory, 'npm.log');
  try {
    mkdirSync(join(directory, 'package'));
    for (const name of packages) {
      writeFileSync(
        manifest,
        JSON.stringify({
          name: options.wrongPackage && name === packages[0] ? 'wrong' : name,
          version,
        }),
      );
      execFileSync('tar', ['-czf', `${name}-${version}.tgz`, 'package'], {
        cwd: directory,
      });
    }
    writeFileSync(
      registry,
      `
      globalThis.fetch = async (url) => new Response(null, {
        status: new URL(url).pathname.startsWith('/temporal-mcp/') ? 200 : 404,
      });
    `,
    );
    writeFileSync(log, '');
    writeFileSync(
      join(directory, 'npm'),
      `#!/usr/bin/env node
      import { appendFileSync } from 'node:fs';
      const args = process.argv.slice(2);
      appendFileSync(process.env.SEMPITERNAL_TEST_NPM_LOG, JSON.stringify(args) + '\\n');
      if (!args.includes('--dry-run')) process.exit(2);
      console.log(JSON.stringify({ newerNpmUsesPackageKeys: {} }));
    `,
      { mode: 0o700 },
    );
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        registry,
        script,
        '--artifacts-directory',
        directory,
        ...(options.publish ? ['--publish'] : []),
      ],
      {
        env: {
          ...process.env,
          PATH: `${directory}${delimiter}${process.env.PATH ?? ''}`,
          SEMPITERNAL_TEST_NPM_LOG: log,
        },
        encoding: 'utf8',
      },
    );
    const calls = readFileSync(log, 'utf8')
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((line: string) => JSON.parse(line) as string[]);
    return { ...result, calls };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

test('dry run verifies every manifest and only simulates available versions', () => {
  const result = runRelease();
  assert.equal(result.status, 0, result.stderr);
  for (const name of packages) {
    assert.ok(result.stdout.includes(`Verified tarball ${name}@${version}`));
  }
  assert.match(result.stderr, /Versions already on npm: temporal-mcp@/);
  assert.equal(result.calls.length, 6);
  assert.ok(result.calls.every((args) => args.includes('--dry-run')));
  assert.ok(result.calls.every((args) => !args[1]?.includes('temporal-mcp')));
});

test('publish mode refuses an occupied version before invoking npm', () => {
  const result = runRelease({ publish: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Versions already on npm: temporal-mcp@/);
  assert.deepEqual(result.calls, []);
});

test('a mislabeled tarball fails before invoking npm', () => {
  const result = runRelease({ wrongPackage: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Package name in .*temporal-server-linux-x64-/);
  assert.deepEqual(result.calls, []);
});

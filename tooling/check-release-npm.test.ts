import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  copyFileSync,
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
const specifierCheck = fileURLToPath(
  new URL('./unresolved-specifiers.ts', import.meta.url),
);
const { version } = JSON.parse(
  readFileSync(
    new URL('../packages/web/package.json', import.meta.url),
    'utf8',
  ),
) as { version: string };
const packages = [
  'temporal-server-linux-x64',
  'temporal-server-linux-arm64',
  'temporal-server-darwin-x64',
  'temporal-server-darwin-arm64',
  'sempiternal-web',
  'sempiternal-mcp',
  'sempiternal',
];

function runRelease(
  options: {
    publish?: boolean;
    bootstrapCli?: boolean;
    wrongPackage?: boolean;
    version?: string;
    allAvailable?: boolean;
    publishedContents?: 'same' | 'different';
    webManifest?: Record<string, Record<string, string>>;
  } = {},
) {
  const directory = mkdtempSync(join(tmpdir(), 'release-npm-test-'));
  const manifest = join(directory, 'package', 'package.json');
  const registry = join(directory, 'registry.mjs');
  const log = join(directory, 'npm.log');
  const releaseVersion = options.version ?? version;
  try {
    mkdirSync(join(directory, 'package'));
    const web = join(directory, 'packages', 'web');
    const tooling = join(directory, 'tooling');
    mkdirSync(web, { recursive: true });
    mkdirSync(tooling);
    writeFileSync(
      join(web, 'package.json'),
      JSON.stringify({ version: releaseVersion }),
    );
    const release = join(tooling, 'release-npm.ts');
    copyFileSync(script, release);
    copyFileSync(specifierCheck, join(tooling, 'unresolved-specifiers.ts'));
    for (const name of packages) {
      writeFileSync(
        manifest,
        JSON.stringify({
          name: options.wrongPackage && name === packages[0] ? 'wrong' : name,
          version: releaseVersion,
          ...(name === 'sempiternal-web' ? options.webManifest : {}),
        }),
      );
      execFileSync(
        'tar',
        ['-czf', `${name}-${releaseVersion}.tgz`, 'package'],
        { cwd: directory },
      );
    }
    writeFileSync(
      registry,
      `
      import { createHash } from 'node:crypto';
      import { readFileSync } from 'node:fs';
      globalThis.fetch = async (url) => {
        if (${Boolean(options.allAvailable)} || !new URL(url).pathname.startsWith('/sempiternal-mcp/')) {
          return new Response(null, { status: 404 });
        }
        const archive = ${options.publishedContents === 'same'}
          ? readFileSync(${JSON.stringify(join(directory, `sempiternal-mcp-${releaseVersion}.tgz`))})
          : 'other contents';
        const integrity = 'sha512-' + createHash('sha512').update(archive).digest('base64');
        return Response.json({ dist: { integrity } });
      };
    `,
    );
    writeFileSync(log, '');
    writeFileSync(
      join(directory, 'npm'),
      `#!/usr/bin/env node
      import { appendFileSync } from 'node:fs';
      const args = process.argv.slice(2);
      appendFileSync(process.env.SEMPITERNAL_TEST_NPM_LOG, JSON.stringify(args) + '\\n');
      console.log(JSON.stringify({ newerNpmUsesPackageKeys: {} }));
    `,
      { mode: 0o700 },
    );
    const result = spawnSync(
      process.execPath,
      [
        '--import',
        registry,
        release,
        '--artifacts-directory',
        directory,
        ...(options.publish ? ['--publish'] : []),
        ...(options.bootstrapCli ? ['--bootstrap-cli'] : []),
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
  assert.match(result.stderr, /Versions already on npm: sempiternal-mcp@/);
  assert.equal(result.calls.length, 6);
  assert.ok(result.calls.every((args) => args.includes('--dry-run')));
  assert.ok(
    result.calls.every((args) => !args[1]?.includes('sempiternal-mcp')),
  );
});

test('publish mode refuses an occupied version with other contents before invoking npm', () => {
  const result = runRelease({ publish: true, publishedContents: 'different' });
  assert.equal(result.status, 1);
  assert.match(
    result.stderr,
    /Versions already on npm with different contents: sempiternal-mcp@/,
  );
  assert.deepEqual(result.calls, []);
});

test('publish mode finishes a release by skipping an identical published archive', () => {
  const result = runRelease({ publish: true, publishedContents: 'same' });
  assert.equal(result.status, 0, result.stderr);
  const published = result.calls
    .filter((args) => !args.includes('--dry-run'))
    .map((args) => args[1]?.split('/').at(-1));
  assert.deepEqual(
    published,
    packages
      .filter((name) => name !== 'sempiternal-mcp')
      .map((name) => `${name}-${version}.tgz`),
  );
});

test('a mislabeled tarball fails before invoking npm', () => {
  const result = runRelease({ wrongPackage: true });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Package name in .*temporal-server-linux-x64-/);
  assert.deepEqual(result.calls, []);
});

test('a tarball with an unresolved dependency specifier fails before invoking npm', () => {
  for (const [field, specifier] of [
    ['dependencies', 'workspace:*'],
    ['devDependencies', 'catalog:'],
    ['optionalDependencies', 'file:../server'],
    ['peerDependencies', 'link:../server'],
  ] as const) {
    const result = runRelease({
      webManifest: { [field]: { example: specifier } },
    });
    assert.equal(result.status, 1, `${field} ${specifier}`);
    assert.ok(
      result.stderr.includes(
        `sempiternal-web ${field} example is unresolved: ${specifier}`,
      ),
      result.stderr,
    );
    assert.deepEqual(result.calls, []);
  }
});

test('a prerelease uses next for verification and publishing', () => {
  const result = runRelease({
    version: '0.2.2-rc.1',
    allAvailable: true,
    publish: true,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.calls.length, 14);
  for (const args of result.calls) {
    const tag = args.indexOf('--tag');
    assert.notEqual(tag, -1);
    assert.equal(args[tag + 1], 'next');
  }
  assert.ok(
    result.calls.slice(0, 7).every((args) => args.includes('--dry-run')),
  );
  assert.ok(result.calls.slice(7).every((args) => !args.includes('--dry-run')));
});

test('the CLI bootstrap verifies all seven archives and publishes only dependencies', () => {
  const result = runRelease({
    allAvailable: true,
    publish: true,
    bootstrapCli: true,
  });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.calls.length, 13);
  assert.ok(
    result.calls.slice(0, 7).every((args) => args.includes('--dry-run')),
  );
  assert.deepEqual(
    result.calls.slice(7).map((args) => args[1]?.split('/').at(-1)),
    packages.slice(0, -1).map((name) => `${name}-${version}.tgz`),
  );
});

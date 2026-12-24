import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { assertResolvedSpecifiers } from './unresolved-specifiers.ts';

const { values } = parseArgs({
  options: {
    publish: { type: 'boolean' },
    'bootstrap-cli': { type: 'boolean' },
    'artifacts-directory': { type: 'string', default: 'artifacts' },
  },
});
const registry = 'https://registry.npmjs.org';
const { version } = JSON.parse(
  readFileSync(
    new URL('../packages/web/package.json', import.meta.url),
    'utf8',
  ),
);
assert.equal(typeof version, 'string');
assert.match(version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/);

const packages = [
  'temporal-server-linux-x64',
  'temporal-server-linux-arm64',
  'temporal-server-darwin-x64',
  'temporal-server-darwin-arm64',
  'sempiternal-web',
  'sempiternal-mcp',
  'sempiternal',
];
const archives = packages.map((name) => ({
  name,
  path: resolve(values['artifacts-directory'], `${name}-${version}.tgz`),
}));

const publishOptions = ['--ignore-scripts', '--registry', registry];
if (version.includes('-')) publishOptions.push('--tag', 'next');
for (const { name, path } of archives) {
  const manifest = JSON.parse(
    execFileSync('tar', ['-xOzf', path, 'package/package.json'], {
      encoding: 'utf8',
    }),
  );
  assert.equal(manifest.name, name, `Package name in ${path}`);
  assert.equal(manifest.version, version, `Package version in ${path}`);
  assertResolvedSpecifiers(manifest);
  console.log(`Verified tarball ${name}@${version}`);
}

// The integrity npm holds for each package already published at this version.
const published = new Map(
  (
    await Promise.all(
      packages.map(async (name) => {
        const response = await fetch(`${registry}/${name}/${version}`, {
          signal: AbortSignal.timeout(15_000),
        });
        assert.ok(
          response.ok || response.status === 404,
          `Registry returned HTTP ${response.status} for ${name}@${version}.`,
        );
        if (!response.ok) {
          await response.body?.cancel();
          return undefined;
        }
        const manifest = (await response.json()) as {
          dist?: { integrity?: string };
        };
        return [name, manifest.dist?.integrity] as const;
      }),
    )
  ).filter((entry) => entry !== undefined),
);

if (published.size) {
  const occupied = [...published.keys()].map((name) => `${name}@${version}`);
  console.warn(`Versions already on npm: ${occupied.join(', ')}.`);
  // A release that stopped partway can finish only with the same archives.
  const different = archives
    .filter(({ name, path }) => {
      const integrity = `sha512-${createHash('sha512').update(readFileSync(path)).digest('base64')}`;
      return published.has(name) && published.get(name) !== integrity;
    })
    .map(({ name }) => `${name}@${version}`);
  if (different.length) {
    const message = `Versions already on npm with different contents: ${different.join(', ')}.`;
    if (values.publish) throw new Error(message);
    console.warn(message);
  }
}

for (const { name, path } of archives) {
  // Newer npm versions reject an occupied version even in dry-run mode.
  if (published.has(name)) continue;
  execFileSync(
    'npm',
    ['publish', path, ...publishOptions, '--dry-run', '--json'],
    {
      stdio: ['ignore', 'ignore', 'inherit'],
    },
  );
}

if (values.publish) {
  const release = values['bootstrap-cli']
    ? archives.filter(({ name }) => name !== 'sempiternal')
    : archives;
  for (const { name, path } of release) {
    if (published.has(name)) continue;
    execFileSync('npm', ['publish', path, ...publishOptions], {
      stdio: 'inherit',
    });
  }
}

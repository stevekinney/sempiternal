import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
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

const published = new Set(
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
        await response.body?.cancel();
        return response.ok ? name : undefined;
      }),
    )
  ).filter((name) => name !== undefined),
);

if (published.size) {
  const occupied = [...published].map((name) => `${name}@${version}`);
  const message = `Versions already on npm: ${occupied.join(', ')}.`;
  if (values.publish) throw new Error(message);
  console.warn(message);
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
  for (const { path } of release) {
    execFileSync('npm', ['publish', path, ...publishOptions], {
      stdio: 'inherit',
    });
  }
}

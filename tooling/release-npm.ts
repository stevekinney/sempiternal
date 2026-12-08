import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const { values } = parseArgs({
  options: {
    publish: { type: 'boolean' },
    'artifacts-directory': { type: 'string', default: 'artifacts' },
  },
});
const registry = 'https://registry.npmjs.org';
const { version } = JSON.parse(
  readFileSync(
    new URL('../packages/temporal-web/package.json', import.meta.url),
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
  'temporal-web',
  'temporal-mcp',
  'temporal-cli',
];
const archives = packages.map((name) => ({
  name,
  path: resolve(values['artifacts-directory'], `${name}-${version}.tgz`),
}));

const publishOptions = ['--ignore-scripts', '--registry', registry];
for (const { name, path } of archives) {
  const manifest = JSON.parse(
    execFileSync('tar', ['-xOzf', path, 'package/package.json'], {
      encoding: 'utf8',
    }),
  );
  assert.equal(manifest.name, name, `Package name in ${path}`);
  assert.equal(manifest.version, version, `Package version in ${path}`);
  execFileSync('npm', ['publish', path, ...publishOptions, '--dry-run', '--json']);
  console.log(`Verified tarball ${name}@${version}`);
}

const published = (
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
      return response.ok ? `${name}@${version}` : undefined;
    }),
  )
).filter((name) => name !== undefined);

if (published.length) {
  const message = `Versions already on npm: ${published.join(', ')}.`;
  if (values.publish) throw new Error(message);
  console.warn(message);
}

if (values.publish) {
  for (const { path } of archives) {
    execFileSync('npm', ['publish', path, ...publishOptions], {
      stdio: 'inherit',
    });
  }
}

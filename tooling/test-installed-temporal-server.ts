import { execFileSync } from 'node:child_process';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import toolchain from './toolchain.json' with { type: 'json' };

const { values } = parseArgs({ options: { host: { type: 'boolean' } } });
const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(
  readFileSync(join(root, 'packages/temporal-web/package.json'), 'utf8'),
) as { version: string };
const architecture = process.arch;
if (architecture !== 'arm64' && architecture !== 'x64')
  throw new Error(`No server package for test architecture ${architecture}.`);
const platform = values.host ? process.platform : 'linux';
const nativePackage = `temporal-server-${platform}-${architecture}`;
const artifacts = join(root, 'artifacts');
const webArchive = join(artifacts, `temporal-web-${version}.tgz`);
const nativeArchive = join(artifacts, `${nativePackage}-${version}.tgz`);
const testFile = join(root, 'tooling/installed-temporal-server.test.ts');

function installationManifest(nativePath: string) {
  return JSON.stringify({
    name: 'installed-temporal-server-test',
    version: '0.0.0',
    private: true,
    dependencies: { '@temporalio/worker': toolchain.temporalSdk },
    overrides: { [nativePackage]: `file:${nativePath}` },
  });
}

mkdirSync(artifacts, { recursive: true });
execFileSync('pnpm', ['pack', '--pack-destination', artifacts], {
  cwd: join(root, 'packages', 'temporal-web'),
  stdio: 'inherit',
});
execFileSync(
  process.execPath,
  [
    join(root, 'tooling/pack-temporal-server.ts'),
    '--platform',
    platform,
    '--architecture',
    architecture,
  ],
  { stdio: 'inherit' },
);

if (values.host) {
  const directory = mkdtempSync(join(tmpdir(), 'installed-temporal-server-'));
  const environment = {
    PATH: [dirname(process.execPath), '/usr/bin', '/bin'].join(delimiter),
    npm_config_cache: join(directory, '.npm-cache'),
    npm_config_userconfig: join(directory, '.npmrc'),
    npm_config_globalconfig: join(directory, 'global.npmrc'),
  };
  try {
    writeFileSync(
      join(directory, 'package.json'),
      installationManifest(nativeArchive),
    );
    const options = {
      cwd: directory,
      env: environment,
      stdio: 'inherit' as const,
    };
    execFileSync(
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund', webArchive],
      options,
    );
    execFileSync(process.execPath, ['--test', testFile], options);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
} else {
  execFileSync(
    'docker',
    [
      'run',
      '--rm',
      '--init',
      '--platform',
      `linux/${architecture === 'x64' ? 'amd64' : architecture}`,
      '--mount',
      `type=bind,source=${webArchive},target=/temporal-web.tgz,readonly`,
      '--mount',
      `type=bind,source=${nativeArchive},target=/native.tgz,readonly`,
      '--mount',
      `type=bind,source=${testFile},target=/acceptance.test.ts,readonly`,
      '--workdir',
      '/clean',
      'node:22.23.2-bookworm-slim',
      'sh',
      '-ec',
      `
        printf '%s\\n' "$1" > package.json
        npm install --ignore-scripts --no-audit --no-fund /temporal-web.tgz
        node --test /acceptance.test.ts
      `,
      'test-installed-temporal-server',
      installationManifest('/native.tgz'),
    ],
    { stdio: 'inherit' },
  );
}

import { execFileSync } from 'node:child_process';
import {
  accessSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import toolchain from './toolchain.json' with { type: 'json' };

const { values } = parseArgs({
  options: {
    host: { type: 'boolean' },
    'artifacts-directory': { type: 'string' },
  },
});
const root = fileURLToPath(new URL('../', import.meta.url));
const { version } = JSON.parse(
  readFileSync(join(root, 'packages/web/package.json'), 'utf8'),
) as { version: string };
const architecture = process.arch;
if (architecture !== 'arm64' && architecture !== 'x64')
  throw new Error(`No server package for test architecture ${architecture}.`);
const platform = values.host ? process.platform : 'linux';
const nativePackage = `temporal-server-${platform}-${architecture}`;
const prebuiltDirectory = values['artifacts-directory'];
const artifacts =
  prebuiltDirectory === undefined
    ? join(root, 'artifacts')
    : resolve(prebuiltDirectory);
const webArchive = join(artifacts, `sempiternal-web-${version}.tgz`);
const cliArchive = join(artifacts, `sempiternal-${version}.tgz`);
const mcpArchive = join(artifacts, `sempiternal-mcp-${version}.tgz`);
const nativeArchive = join(artifacts, `${nativePackage}-${version}.tgz`);
const testFile = join(root, 'tooling/installed-temporal-server.test.ts');

function installationManifest(
  nativePath: string,
  packages: { temporalCli: string; temporalMcp: string; temporalWeb: string },
) {
  return JSON.stringify({
    name: 'installed-temporal-server-test',
    version: '0.0.0',
    private: true,
    dependencies: {
      '@lostgradient/chatgpt-sign-in': '0.1.0',
      '@lostgradient/model-connections': '0.1.0',
      '@temporalio/worker': toolchain.temporalSdk,
      sempiternal: `file:${packages.temporalCli}`,
      'sempiternal-mcp': `file:${packages.temporalMcp}`,
      'sempiternal-web': `file:${packages.temporalWeb}`,
    },
    overrides: { [nativePackage]: `file:${nativePath}` },
  });
}

function cliOnlyManifest(
  nativePath: string,
  packages: { temporalCli: string; temporalMcp: string; temporalWeb: string },
) {
  return JSON.stringify({
    name: 'installed-temporal-cli-test',
    version: '0.0.0',
    private: true,
    dependencies: {
      sempiternal: `file:${packages.temporalCli}`,
      'sempiternal-mcp': `file:${packages.temporalMcp}`,
      'sempiternal-web': `file:${packages.temporalWeb}`,
    },
    overrides: { [nativePackage]: `file:${nativePath}` },
  });
}

function webOnlyManifest(webPath: string, nativePath: string) {
  return JSON.stringify({
    name: 'installed-temporal-web-test',
    version: '0.0.0',
    private: true,
    dependencies: { 'sempiternal-web': `file:${webPath}` },
    overrides: { [nativePackage]: `file:${nativePath}` },
  });
}

function mcpOnlyManifest(webPath: string, mcpPath: string, nativePath: string) {
  return JSON.stringify({
    name: 'installed-temporal-mcp-test',
    version: '0.0.0',
    private: true,
    dependencies: {
      'sempiternal-mcp': `file:${mcpPath}`,
      'sempiternal-web': `file:${webPath}`,
    },
    overrides: { [nativePackage]: `file:${nativePath}` },
  });
}

if (prebuiltDirectory === undefined) {
  mkdirSync(artifacts, { recursive: true });
  for (const directory of ['web', 'cli', 'mcp']) {
    execFileSync('pnpm', ['pack', '--pack-destination', artifacts], {
      cwd: join(root, 'packages', directory),
      stdio: 'inherit',
    });
  }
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
} else {
  for (const archive of [webArchive, cliArchive, mcpArchive, nativeArchive]) {
    accessSync(archive);
  }
}

if (values.host) {
  const directory = mkdtempSync(join(tmpdir(), 'installed-temporal-server-'));
  const environment = {
    PATH: [
      dirname(process.execPath),
      ...(process.platform === 'darwin' ? ['/usr/bin', '/bin'] : []),
    ].join(delimiter),
    npm_config_cache: join(directory, '.npm-cache'),
    npm_config_userconfig: join(directory, '.npmrc'),
    npm_config_globalconfig: join(directory, 'global.npmrc'),
  };
  try {
    const webOnly = mkdtempSync(join(tmpdir(), 'installed-temporal-web-'));
    try {
      writeFileSync(
        join(webOnly, 'package.json'),
        webOnlyManifest(webArchive, nativeArchive),
      );
      const webOnlyOptions = {
        cwd: webOnly,
        env: environment,
        stdio: 'inherit' as const,
      };
      execFileSync(
        'npm',
        ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
        webOnlyOptions,
      );
      execFileSync(
        process.execPath,
        ['--test', '--test-name-pattern=^installed sempiternal-web', testFile],
        webOnlyOptions,
      );
    } finally {
      rmSync(webOnly, { recursive: true, force: true });
    }
    const cliOnly = mkdtempSync(join(tmpdir(), 'installed-temporal-cli-'));
    try {
      writeFileSync(
        join(cliOnly, 'package.json'),
        cliOnlyManifest(nativeArchive, {
          temporalCli: cliArchive,
          temporalMcp: mcpArchive,
          temporalWeb: webArchive,
        }),
      );
      const cliOptions = {
        cwd: cliOnly,
        env: environment,
        stdio: 'inherit' as const,
      };
      execFileSync(
        'npm',
        ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
        cliOptions,
      );
      execFileSync(
        process.execPath,
        ['--test', '--test-name-pattern=^installed CLI', testFile],
        cliOptions,
      );
    } finally {
      rmSync(cliOnly, { recursive: true, force: true });
    }
    writeFileSync(
      join(directory, 'package.json'),
      installationManifest(nativeArchive, {
        temporalCli: cliArchive,
        temporalMcp: mcpArchive,
        temporalWeb: webArchive,
      }),
    );
    const options = {
      cwd: directory,
      env: environment,
      stdio: 'inherit' as const,
    };
    execFileSync(
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
      options,
    );
    execFileSync(
      process.execPath,
      ['--test', '--test-name-pattern=^packed CLI', testFile],
      options,
    );
    const mcpOnly = mkdtempSync(join(tmpdir(), 'installed-temporal-mcp-'));
    try {
      writeFileSync(
        join(mcpOnly, 'package.json'),
        mcpOnlyManifest(webArchive, mcpArchive, nativeArchive),
      );
      const mcpOptions = {
        cwd: mcpOnly,
        env: environment,
        stdio: 'inherit' as const,
      };
      execFileSync(
        'npm',
        ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
        mcpOptions,
      );
      execFileSync(
        process.execPath,
        ['--test', '--test-name-pattern=^standalone MCP', testFile],
        mcpOptions,
      );
    } finally {
      rmSync(mcpOnly, { recursive: true, force: true });
    }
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
      `type=bind,source=${webArchive},target=/sempiternal-web.tgz,readonly`,
      '--mount',
      `type=bind,source=${cliArchive},target=/sempiternal.tgz,readonly`,
      '--mount',
      `type=bind,source=${mcpArchive},target=/sempiternal-mcp.tgz,readonly`,
      '--mount',
      `type=bind,source=${nativeArchive},target=/native.tgz,readonly`,
      '--mount',
      `type=bind,source=${testFile},target=/acceptance.test.ts,readonly`,
      '--mount',
      `type=bind,source=${join(root, 'documentation/examples/native-quickstart')},target=/documentation/examples/native-quickstart,readonly`,
      '--mount',
      `type=bind,source=${join(root, 'documentation/examples/native-model-activity')},target=/documentation/examples/native-model-activity,readonly`,
      '--workdir',
      '/clean',
      'node:26.13.1-bookworm-slim',
      'sh',
      '-ec',
      `
        mkdir /web-only
        printf '%s\\n' "$1" > /web-only/package.json
        cd /web-only
        npm install --ignore-scripts --no-audit --no-fund
        node --test --test-name-pattern='^installed sempiternal-web' /acceptance.test.ts
        cd /clean
        printf '%s\\n' "$2" > package.json
        npm install --ignore-scripts --no-audit --no-fund
        node --test --test-name-pattern='^packed CLI' /acceptance.test.ts
        cd /clean
        mkdir /mcp-only
        printf '%s\n' "$3" > /mcp-only/package.json
        cd /mcp-only
        npm install --ignore-scripts --no-audit --no-fund
        node --test --test-name-pattern='^standalone MCP' /acceptance.test.ts
        mkdir /cli-only
        printf '%s\\n' "$4" > /cli-only/package.json
        cd /cli-only
        npm install --ignore-scripts --no-audit --no-fund
        node --test --test-name-pattern='^installed CLI' /acceptance.test.ts
      `,
      'test-installed-temporal-server',
      webOnlyManifest('/sempiternal-web.tgz', '/native.tgz'),
      installationManifest('/native.tgz', {
        temporalCli: '/sempiternal.tgz',
        temporalMcp: '/sempiternal-mcp.tgz',
        temporalWeb: '/sempiternal-web.tgz',
      }),
      mcpOnlyManifest(
        '/sempiternal-web.tgz',
        '/sempiternal-mcp.tgz',
        '/native.tgz',
      ),
      cliOnlyManifest('/native.tgz', {
        temporalCli: '/sempiternal.tgz',
        temporalMcp: '/sempiternal-mcp.tgz',
        temporalWeb: '/sempiternal-web.tgz',
      }),
    ],
    { stdio: 'inherit' },
  );
}

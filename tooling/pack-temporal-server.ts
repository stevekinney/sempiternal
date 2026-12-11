import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const workspace = fileURLToPath(new URL('../', import.meta.url));
const { packageManager } = JSON.parse(
  readFileSync(join(workspace, 'package.json'), 'utf8'),
) as { packageManager: string };
const packageVersion = JSON.parse(
  readFileSync(
    join(workspace, 'packages/sempiternal-web/package.json'),
    'utf8',
  ),
).version as string;

const platformNames = ['darwin', 'linux'] as const;
const architectureNames = ['arm64', 'x64'] as const;
type Platform = (typeof platformNames)[number];
type Architecture = (typeof architectureNames)[number];

function optionValue<T extends string>(
  value: string | undefined,
  name: string,
  allowed: readonly T[],
): T {
  if (!value || !allowed.includes(value as T)) {
    throw new Error(`${name} must be one of ${allowed.join(', ')}`);
  }
  return value as T;
}

function currentPlatform(): Platform {
  return optionValue(
    process.platform === 'darwin' ? 'darwin' : process.platform,
    'platform',
    platformNames,
  );
}

function currentArchitecture(): Architecture {
  return optionValue(
    process.arch === 'arm64'
      ? 'arm64'
      : process.arch === 'x64'
        ? 'x64'
        : process.arch,
    'architecture',
    architectureNames,
  );
}

function run(
  command: string,
  arguments_: string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
) {
  const result = spawnSync(command, arguments_, {
    cwd,
    env: { ...process.env, ...env },
    stdio: 'inherit',
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} exited with status ${result.status ?? 'unknown'}`,
    );
  }
}

function writeNotices(
  destination: string,
  directory: string,
  environment: NodeJS.ProcessEnv,
) {
  const go = (...arguments_: string[]) =>
    execFileSync('go', arguments_, {
      cwd: directory,
      env: environment,
      encoding: 'utf8',
    }).trim();
  const modules = go(
    'list',
    '-deps',
    '-f',
    '{{with .Module}}{{if not .Main}}{{.Path}} {{.Version}}|{{.Dir}}{{end}}{{end}}',
    '.',
  );
  const dependencies = new Set([
    `Go Standard Library|${go('env', 'GOROOT')}`,
    ...modules.split('\n').filter(Boolean),
  ]);
  const sections: string[] = [];
  for (const dependency of [...dependencies].sort()) {
    const [name, source] = dependency.split('|', 2);
    if (!name || !source)
      throw new Error('Go did not report dependency source for notices.');
    const files = readdirSync(source, { withFileTypes: true })
      .filter(
        (entry) =>
          entry.isFile() &&
          /^(?:LICEN[CS]E|COPYING|COPYRIGHT|NOTICE|PATENTS|THIRD_PARTY_NOTICES)(?:[._-]|$)/i.test(
            entry.name,
          ),
      )
      .map((entry) => entry.name)
      .sort();
    for (const file of files)
      sections.push(
        `${name} (${file})\n\n${readFileSync(join(source, file), 'utf8').trim()}\n`,
      );
  }
  writeFileSync(destination, sections.join('\n'));
}

function main() {
  const { values } = parseArgs({
    options: {
      platform: { type: 'string' },
      architecture: { type: 'string' },
      destination: { type: 'string', default: join(workspace, 'artifacts') },
    },
    strict: true,
  });
  const platform = values.platform
    ? optionValue(values.platform, 'platform', platformNames)
    : currentPlatform();
  const architecture = values.architecture
    ? optionValue(values.architecture, 'architecture', architectureNames)
    : currentArchitecture();
  const name = `temporal-server-${platform}-${architecture}`;
  const source = join(workspace, 'distribution', name);
  const manifest = JSON.parse(
    readFileSync(join(source, 'package.json'), 'utf8'),
  ) as {
    name: string;
    version: string;
    os?: string[];
    cpu?: string[];
  };
  if (manifest.name !== name)
    throw new Error(`Package name mismatch in ${name}`);
  if (manifest.os?.length !== 1 || manifest.os[0] !== platform) {
    throw new Error(`${name} must declare os metadata for ${platform}`);
  }
  if (manifest.cpu?.length !== 1 || manifest.cpu[0] !== architecture) {
    throw new Error(`${name} must declare cpu metadata for ${architecture}`);
  }
  if (manifest.version !== packageVersion) {
    throw new Error(
      `${name} version ${manifest.version} does not match sempiternal-web ${packageVersion}`,
    );
  }

  const staging = mkdtempSync(join(tmpdir(), 'temporal-server-package-'));
  try {
    const stagedPackage = join(staging, name);
    cpSync(source, stagedPackage, { recursive: true });
    cpSync(join(workspace, 'LICENSE'), join(stagedPackage, 'LICENSE'));
    // Packing runs outside the workspace, where pnpm would otherwise use the global version.
    writeFileSync(
      join(stagedPackage, 'package.json'),
      JSON.stringify({ ...manifest, packageManager }, null, 2) + '\n',
    );
    const binary = join(stagedPackage, 'bin', 'temporal-server');
    mkdirSync(join(stagedPackage, 'bin'), { recursive: true });
    const module = join(workspace, 'cli');
    const environment = {
      ...process.env,
      CGO_ENABLED: '0',
      GOOS: platform,
      GOARCH: architecture === 'x64' ? 'amd64' : 'arm64',
    };
    run(
      'go',
      [
        'build',
        '-trimpath',
        '-buildvcs=false',
        '-ldflags=-s -w',
        '-o',
        binary,
        '.',
      ],
      module,
      environment,
    );
    writeNotices(
      join(stagedPackage, 'THIRD_PARTY_NOTICES.txt'),
      module,
      environment,
    );
    mkdirSync(values.destination, { recursive: true });
    run(
      'pnpm',
      ['pack', '--pack-destination', values.destination],
      stagedPackage,
    );
    console.log(join(values.destination, `${name}-${manifest.version}.tgz`));
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

if (import.meta.main) main();

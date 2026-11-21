import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  copyFileSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import toolchain from './toolchain.json' with { type: 'json' };

const workspace = fileURLToPath(new URL('../', import.meta.url));
const launcher = join(workspace, 'cli');
const scratch = mkdtempSync(join(tmpdir(), 'temporal-compatibility-'));
const serverVersion = toolchain.temporalServerMinimum;
const apiVersion = toolchain.temporalServerMinimumGoApi;
const executable = join(scratch, 'temporal-server');

function adaptLauncher(source: string) {
  // The older release owns different providers and has none of these dynamic settings.
  // Use the providers from its upstream temporal.TopLevelModule and frontend provider.
  const changes = [
    ['\t"go.temporal.io/server/chasm/lib/activity"\n', '', 1],
    ['\t"go.temporal.io/server/chasm/lib/nexusoperation"\n', '', 1],
    [
      /^\s+activity\.EnableStandaloneActivityOperatorCommands\.Key\(\):.*\n/m,
      '',
      1,
    ],
    [
      /^\s+dynamicconfig\.FrontendEnableBatchOperationsForStandaloneActivities\.Key\(\):.*\n/m,
      '',
      1,
    ],
    [/^\s+nexusoperation\.Enabled\.Key\(\):.*\n/m, '', 1],
    [
      'temporal.ServerOptionsProvider,',
      'temporal.ServerOptionsProvider,\n\t\ttemporal.PersistenceFactoryProvider,',
      1,
    ],
    [
      'fx.Supply([]grpc.UnaryServerInterceptor(nil))',
      'fx.Supply([]grpc.UnaryServerInterceptor(nil), []grpc.StreamServerInterceptor(nil))',
      2,
    ],
  ] as const;
  for (const [before, after, count] of changes) {
    const matches =
      typeof before === 'string'
        ? source.split(before).length - 1
        : [...source.matchAll(new RegExp(before, 'gm'))].length;
    assert.equal(matches, count, `Unexpected launcher source for ${before}`);
    source =
      typeof before === 'string'
        ? source.replaceAll(before, after)
        : source.replace(before, after);
  }
  return source;
}

try {
  for (const name of readdirSync(launcher)) {
    if (name.endsWith('.go') && !name.endsWith('_test.go'))
      copyFileSync(join(launcher, name), join(scratch, name));
  }
  const serverGo = join(scratch, 'server.go');
  writeFileSync(serverGo, adaptLauncher(readFileSync(serverGo, 'utf8')));

  const moduleFile = readFileSync(join(launcher, 'go.mod'), 'utf8');
  // Resolve indirect dependencies from the minimum server's module graph.
  const firstRequireBlock = moduleFile.slice(0, moduleFile.indexOf('\n)') + 3);
  assert.match(firstRequireBlock, /go\.temporal\.io\/server v\d+\.\d+\.\d+/);
  writeFileSync(join(scratch, 'go.mod'), firstRequireBlock);
  const go = (...arguments_: string[]) =>
    execFileSync('go', arguments_, { cwd: scratch, stdio: 'inherit' });
  go(
    'mod',
    'edit',
    `-require=go.temporal.io/server@v${serverVersion}`,
    `-replace=go.temporal.io/api=go.temporal.io/api@v${apiVersion}`,
  );
  go('build', '-mod=mod', '-buildvcs=false', '-o', executable, '.');
  const selected = execFileSync(
    'go',
    ['list', '-m', '-json', 'go.temporal.io/server'],
    {
      cwd: scratch,
      encoding: 'utf8',
    },
  );
  assert.equal(
    z.object({ Version: z.string() }).parse(JSON.parse(selected)).Version,
    `v${serverVersion}`,
  );
  execFileSync(
    'pnpm',
    [
      '--filter',
      '@temporal-toolkit/temporal-fixture',
      'exec',
      'tsx',
      'parity.ts',
      '--server-executable',
      executable,
      '--server-version',
      serverVersion,
    ],
    { cwd: workspace, stdio: 'inherit' },
  );
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

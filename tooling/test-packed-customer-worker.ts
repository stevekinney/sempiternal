/**
 * Pack `sempiternal-web`, install the archive outside the workspace and run the
 * Worker conformance test there, so it can only see what a consumer gets.
 */
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { toolkitExecutable } from './temporal-server.ts';
import toolchain from './toolchain.json' with { type: 'json' };

const root = fileURLToPath(new URL('../', import.meta.url));
const test = 'fixtures/temporal/customer-worker-conformance.test.ts';
const sources = [
  test,
  'fixtures/temporal/customer-conformance-receiver.ts',
  'fixtures/temporal/customer-worker-enrollment.ts',
  'fixtures/temporal/customer-worker-workflow.ts',
  'documentation/examples/native-model-activity/recovery.ts',
];

const catalog = JSON.parse(
  execFileSync('pnpm', ['config', 'get', 'catalog', '--json'], {
    cwd: root,
    encoding: 'utf8',
  }),
) as Record<string, string>;
const executable = await toolkitExecutable();
const directory = mkdtempSync(join(tmpdir(), 'customer-conformance-'));
try {
  execFileSync('pnpm', ['pack', '--pack-destination', directory], {
    cwd: join(root, 'packages', 'web'),
  });
  const [archive, ...others] = readdirSync(directory);
  assert.ok(
    archive?.endsWith('.tgz') && !others.length,
    'expected one archive',
  );
  const tarball = join(directory, String(archive));
  for (const source of sources)
    cpSync(join(root, source), join(directory, source));
  writeFileSync(
    join(directory, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      packageManager: `pnpm@${toolchain.pnpm}`,
      dependencies: {
        'sempiternal-web': `file:${tarball}`,
        '@lostgradient/backchannel': '0.5.0',
        ...Object.fromEntries(
          ['client', 'common', 'worker', 'workflow'].map((name) => [
            `@temporalio/${name}`,
            catalog[`@temporalio/${name}`],
          ]),
        ),
      },
    }),
  );
  const workspace = readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8');
  writeFileSync(
    join(directory, 'pnpm-workspace.yaml'),
    workspace.slice(workspace.indexOf('allowBuilds:')),
  );
  execFileSync('pnpm', ['install'], { cwd: directory, stdio: 'inherit' });
  const { status } = spawnSync(process.execPath, ['--test', test], {
    cwd: directory,
    stdio: 'inherit',
    env: {
      ...process.env,
      TEMPORAL_SERVER_EXECUTABLE: executable,
      SEMPITERNAL_WEB_ARCHIVE: tarball,
    },
  });
  process.exitCode = status ?? 1;
} finally {
  rmSync(directory, { recursive: true, force: true });
  assert.equal(existsSync(directory), false);
}

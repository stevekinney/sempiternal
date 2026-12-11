// The `temporal-ui-live-setup` Playwright project: builds and starts a dedicated, seeded Temporal
// server for the live specs. The cold start (a Go build, a seeded fixture, a server) lives here, not
// in the specs, so a live test only starts a workflow and polls Visibility and History.

import { spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, test } from '@playwright/test';
import { assertLivePrerequisites } from './temporal-ui-live-prerequisites.ts';
import {
  liveDataDirectory,
  liveTemporalPort,
  portAccepts,
  root,
  scratchBundlePath,
  serverLogPath,
  stateDirectory,
  statePath,
  type LiveState,
} from './temporal-ui-live-state.ts';
import toolchain from './toolchain.json' with { type: 'json' };

// Building the embedded server, seeding the standard fixture and starting a server is minutes of work.
test.setTimeout(900_000);

function run(command: string, args: string[]): string {
  const result = spawnSync(command, args, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(
      `${command} ${args.join(' ')} exited with ${result.status ?? 'no status'}.\n${result.stdout}\n${result.stderr}`,
    );
  }
  return result.stdout;
}

test('starts and seeds the live Temporal server', async () => {
  await assertLivePrerequisites();

  // The application's receipts, saved views and artifacts describe workflows of a Temporal server
  // that no longer exists: each run seeds a new database. A directory left over from earlier runs
  // would make every journal listing read all of them, so how long a live test waited would depend
  // on how many runs came before it. Every run starts from an empty one.
  rmSync(liveDataDirectory, { recursive: true, force: true });

  // The repository is built before the Playwright run (`pnpm test:browser` and `pnpm verify` build
  // first). Seeding does not rebuild, because a rebuild rewrites `dist` while the stubbed and visual
  // projects, which run in parallel, are importing it.
  for (const built of [
    'packages/sempiternal-web/dist/index.js',
    'packages/sempiternal-cli/dist/operator-host.js',
  ]) {
    expect(
      existsSync(join(root, built)),
      `${built} is missing: run \`pnpm run build\` before the live project`,
    ).toBe(true);
  }
  const fixture = ['--filter', '@temporal-toolkit/temporal-fixture', 'run'];
  const seeded = run('pnpm', [...fixture, 'seed', '--profile', 'standard']);
  const manifest = seeded.trim().split('\n').at(-1) ?? '';
  expect(
    existsSync(manifest),
    `the seed printed no manifest path:\n${seeded}`,
  ).toBe(true);
  // The seeded database is checked by the repository's own verifier before anything serves it.
  run('pnpm', [...fixture, 'verify', '--manifest', manifest]);

  const { ownership } = JSON.parse(readFileSync(manifest, 'utf8')) as {
    ownership: {
      prefix: string;
      namespace: string;
      handlerNamespace: string;
      taskQueue: string;
    };
  };
  const namespaces = [
    'default',
    ownership.namespace,
    ownership.handlerNamespace,
  ];
  const port = liveTemporalPort();
  mkdirSync(stateDirectory, { recursive: true });
  rmSync(`${statePath}.ready`, { force: true });
  const log = openSync(serverLogPath, 'w');
  const child = spawn(
    process.execPath,
    [
      join(root, 'tooling/temporal-ui-live-server.ts'),
      join(dirname(manifest), 'temporal.sqlite'),
      // Matching keeps a queue's pollers for five minutes after they stop. The live specs of the task
      // queue page read a stopped worker's queue within seconds, so this server forgets a poller after
      // a few. It is this server only: the fixture package's own profile keeps the default.
      JSON.stringify([
        ...toolchain.featureFlags.standard,
        'matching.PollerHistoryTTL="4s"',
      ]),
      ...namespaces,
    ],
    { cwd: root, detached: true, stdio: ['ignore', log, log] },
  );
  child.unref();
  expect(child.pid).toBeDefined();

  await expect
    .poll(() => existsSync(`${statePath}.ready`) && portAccepts(port), {
      message: `the live server did not start; see ${serverLogPath}`,
      timeout: 240_000,
      intervals: [500],
    })
    .toBe(true);
  const ready = JSON.parse(readFileSync(`${statePath}.ready`, 'utf8')) as {
    pid: number;
    address: string;
    namespaces: string[];
  };
  // The scratch workflow is bundled once here, so a spec that runs a worker does not pay for bundling.
  const { bundleScratchWorkflows } =
    await import('../fixtures/temporal/ui-scratch.ts');
  await bundleScratchWorkflows(scratchBundlePath);
  const state: LiveState = {
    pid: ready.pid,
    address: ready.address,
    namespaces: ready.namespaces,
    fixture: ownership,
    manifest,
  };
  writeFileSync(statePath, `${JSON.stringify(state, null, 2)}\n`);
});

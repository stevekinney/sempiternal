import assert from 'node:assert/strict';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join } from 'node:path';
import test from 'node:test';
import { developmentPort, developmentServices } from './ports.ts';
import {
  readRecord,
  readyAddress,
  recordPath,
  removeRecord,
  servicePlan,
  writeRecord,
} from './serve.ts';

const repository = join(import.meta.dirname, '../..');

/** The names of the workspace's real packages. */
function workspacePackages(): string[] {
  return ['applications', 'packages', 'fixtures'].flatMap((directory) =>
    readdirSync(join(repository, directory)).flatMap((entry) => {
      const manifest = join(repository, directory, entry, 'package.json');
      return existsSync(manifest)
        ? [
            (JSON.parse(readFileSync(manifest, 'utf8')) as { name: string })
              .name,
          ]
        : [];
    }),
  );
}

test('every script and directory a plan names exists in this checkout', () => {
  const packages = workspacePackages();
  for (const service of developmentServices) {
    const plan = servicePlan(service, repository, 0);
    for (const step of [...plan.steps, plan.server]) {
      assert.equal(existsSync(step.cwd), true, `${step.cwd} is missing`);
      for (const word of step.command) {
        // A `.bin` entry exists only after the install; its package directory is checked above.
        if (isAbsolute(word) && word.endsWith('.ts'))
          assert.equal(existsSync(word), true, `${word} is missing`);
      }
      const filter = step.command[step.command.indexOf('--filter') + 1];
      if (step.command.includes('--filter'))
        assert.equal(
          packages.includes((filter ?? '').replace(/\^?\.\.\.$/, '')),
          true,
          `${filter} names no workspace package`,
        );
    }
  }
});

test('the playground plan runs the Vite the playground itself depends on', () => {
  const plan = servicePlan('playground', repository, 0);
  const manifest = JSON.parse(
    readFileSync(join(plan.server.cwd, 'package.json'), 'utf8'),
  ) as { devDependencies: Record<string, string>; scripts: { dev: string } };
  assert.equal(
    plan.server.command[0],
    join(plan.server.cwd, 'node_modules/.bin/vite'),
  );
  assert.ok(manifest.devDependencies.vite);
  // The plan is the package's own `dev` script, with the address made explicit.
  assert.equal(manifest.scripts.dev, 'node scripts/build-wasm.ts && vite');
});

test('each service binds a strict loopback port of its own checkout', () => {
  for (const offset of [0, 300]) {
    const addresses = developmentServices.map((service) => {
      const plan = servicePlan(service, repository, offset);
      const port = String(developmentPort(service, offset));
      assert.equal(plan.server.command.includes(port), true);
      assert.equal(plan.address.includes(`127.0.0.1:${port}`), true);
      if (service !== 'temporal')
        assert.equal(plan.server.command.includes('--strictPort'), true);
      return plan.address;
    });
    assert.equal(new Set(addresses).size, addresses.length);
  }
});

test('the application is pointed at its own checkout’s Temporal and data', () => {
  const plan = servicePlan('temporal-ui', repository, 300);
  const [profiles] = plan.files;
  assert.equal(
    plan.server.environment.TEMPORAL_UI_PROFILES_FILE,
    profiles?.path,
  );
  assert.deepEqual(JSON.parse(profiles?.content ?? ''), {
    profiles: {
      local: {
        address: servicePlan('temporal', repository, 300).address,
        namespace: 'default',
      },
    },
  });
  // Both live under the directory Git ignores, so `wt remove` never sees them as untracked.
  const ignored = readFileSync(join(repository, '.gitignore'), 'utf8');
  assert.equal(ignored.split('\n').includes('.toolkit/'), true);
  for (const path of [
    profiles?.path ?? '',
    plan.server.environment.TEMPORAL_UI_DATA_DIRECTORY ?? '',
    recordPath(repository, 'temporal-ui'),
  ])
    assert.equal(path.startsWith(join(repository, '.toolkit/')), true);
});

test('only a ready line that names a loopback address is one', () => {
  assert.equal(
    readyAddress('{"address":"127.0.0.1:10350","namespaces":["default"]}'),
    '127.0.0.1:10350',
  );
  assert.equal(readyAddress('{"address":"example.test:7233"}'), undefined);
  assert.equal(readyAddress('Building the embedded server'), undefined);
  assert.equal(readyAddress('{"level":"info"}'), undefined);
});

test('a record round-trips, and only its own supervisor removes it', () => {
  const root = mkdtempSync(join(tmpdir(), 'worktree-serve-'));
  const record = {
    service: 'playground',
    pid: 4242,
    address: 'http://127.0.0.1:10352/',
    startedAt: '2026-12-11T00:00:00.000Z',
  } as const;
  writeRecord(root, record);
  assert.deepEqual(readRecord(root, 'playground'), record);
  assert.deepEqual(readdirSync(dirname(recordPath(root, 'playground'))), [
    'playground.json',
  ]);
  removeRecord(root, 'playground', 1);
  assert.deepEqual(readRecord(root, 'playground'), record);
  removeRecord(root, 'playground', 4242);
  assert.equal(readRecord(root, 'playground'), undefined);
});

test('a record for another service or a non-loopback address is not read', () => {
  const root = mkdtempSync(join(tmpdir(), 'worktree-serve-'));
  writeRecord(root, {
    service: 'temporal',
    pid: 1,
    address: '127.0.0.1:7233',
    startedAt: 'now',
  });
  const path = recordPath(root, 'temporal');
  assert.equal(readRecord(root, 'temporal')?.address, '127.0.0.1:7233');
  for (const change of [
    { address: 'https://example.test/' },
    { address: 'example.test:7233' },
    { service: 'playground' },
    { pid: 'one' },
  ]) {
    writeFileSync(
      path,
      JSON.stringify({
        service: 'temporal',
        pid: 1,
        address: '127.0.0.1:7233',
        startedAt: 'now',
        ...change,
      }),
    );
    assert.equal(readRecord(root, 'temporal'), undefined);
  }
});

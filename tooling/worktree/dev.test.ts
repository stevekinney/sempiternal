import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { afterEach } from 'node:test';
import {
  devGroup,
  devStart,
  devStatus,
  devStop,
  type DevWorld,
  resolveCheckout,
  runDev,
  startWaitMilliseconds,
  stopGraceMilliseconds,
  taskCommand,
} from './dev.ts';
import { FakePueue } from './fake-pueue.ts';
import type { DevelopmentService } from './ports.ts';
import { defaultRunner, Pueue, type Runner, taskLabel } from './pueue.ts';
import { recordPath, stateDirectory, writeRecord } from './serve.ts';

const repository = realpathSync(join(import.meta.dirname, '../..'));
/** A supervisor the fake world calls alive. */
const supervisor = 4242;

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0))
    rmSync(root, { recursive: true, force: true });
});

type Fixture = {
  root: string;
  world: DevWorld;
  daemon: FakePueue;
  /** The addresses that answer. */
  answering: Set<string>;
  clock: { now: number };
  /** Record `service`'s server as one a live supervisor runs, answering or not. */
  serve: (service: DevelopmentService, answers?: boolean) => string;
};

/** A checkout in a temporary directory, with a fake Pueue, fake servers and a fake clock. */
function fixture(): Fixture {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'worktree-dev-')));
  roots.push(root);
  const daemon = new FakePueue();
  const answering = new Set<string>();
  const clock = { now: 1_000_000 };
  const runner: Runner = (command) => {
    if (command[0] === 'pueue' || command[0] === 'env')
      return daemon.run(command);
    assert.equal(command[0], 'git');
    return { code: 0, stdout: `${root}\n`, stderr: '' };
  };
  const world: DevWorld = {
    runner,
    pueue: new Pueue(runner),
    environment: {
      PATH: '/usr/bin',
      ANTHROPIC_API_KEY: 'secret',
      GITHUB_TOKEN: 'secret',
    },
    answers: async (address) => answering.has(address),
    isAlive: (pid) => pid === supervisor || pid === process.pid,
    sleep: async (milliseconds) => {
      clock.now += milliseconds;
    },
    now: () => clock.now,
    pid: process.pid,
    node: '/opt/node/bin/node',
  };
  const serve = (service: DevelopmentService, answers = true) => {
    const address =
      service === 'temporal'
        ? '127.0.0.1:10350'
        : `http://127.0.0.1:${service === 'temporal-ui' ? 10351 : 10352}/`;
    writeRecord(root, {
      service,
      pid: supervisor,
      address,
      startedAt: new Date(clock.now).toISOString(),
    });
    if (answers) answering.add(address);
    return address;
  };
  return { root, world, daemon, answering, clock, serve };
}

const label = (service: DevelopmentService, root: string) =>
  taskLabel(`dev-${service}`, root);
const states = (status: { services: { state: string }[] }) =>
  status.services.map(({ state }) => state);

test('start adds one task per service to an unlimited group and reuses them', async () => {
  const { root, world, daemon } = fixture();
  const first = await devStart(world, root);
  const second = await devStart(world, root);
  assert.equal(daemon.tasks.length, 3);
  assert.deepEqual(
    first.services.map(({ taskId }) => taskId),
    second.services.map(({ taskId }) => taskId),
  );
  assert.deepEqual(states(first), ['starting', 'starting', 'starting']);
  for (const task of daemon.tasks) {
    assert.equal(task.path, root);
    assert.equal(task.group, devGroup);
    // Credentials in the adding shell never reach Pueue's state file.
    assert.deepEqual(task.unset, ['ANTHROPIC_API_KEY', 'GITHUB_TOKEN']);
  }
  assert.deepEqual(
    daemon.tasks.map((task) => task.label),
    [
      label('temporal', root),
      label('temporal-ui', root),
      label('playground', root),
    ],
  );
  // A group limit of one would queue a second checkout's server behind the first.
  assert.equal(daemon.groups[devGroup], 0);
});

test('the task command runs a supervisor that exists in this checkout', () => {
  const command = taskCommand("/opt/it's node/bin/node", 'temporal-ui');
  assert.equal(
    command,
    "exec '/opt/it'\\''s node/bin/node' tooling/worktree/serve.ts temporal-ui",
  );
  // The path is relative to the task's working directory, which is the checkout's root.
  assert.equal(existsSync(join(repository, 'tooling/worktree/serve.ts')), true);
  assert.equal(resolveCheckout(defaultRunner, import.meta.dirname), repository);
});

test('start names only the requested services', async () => {
  const { root, world, daemon } = fixture();
  const status = await devStart(world, root, ['playground']);
  assert.deepEqual(
    daemon.tasks.map((task) => task.label),
    [label('playground', root)],
  );
  assert.deepEqual(
    status.services.map(({ service }) => service),
    ['playground'],
  );
});

test('a task with this label in another directory is not this checkout’s', async () => {
  const { root, world, daemon } = fixture();
  daemon.seed({
    label: label('temporal', root),
    path: '/elsewhere',
    group: devGroup,
    command: 'x',
    status: 'Running',
  });
  assert.deepEqual(states(await devStatus(world, root, ['temporal'])), [
    'stopped',
  ]);
  await devStop(world, root, ['temporal']);
  assert.equal(daemon.tasks[0]?.status, 'Running');
});

test('a running task is starting until its recorded server answers', async () => {
  const { root, world, serve, answering } = fixture();
  await devStart(world, root, ['temporal']);
  assert.deepEqual(states(await devStatus(world, root, ['temporal'])), [
    'starting',
  ]);
  const address = serve('temporal', false);
  assert.deepEqual(states(await devStatus(world, root, ['temporal'])), [
    'starting',
  ]);
  answering.add(address);
  const [status] = (await devStatus(world, root, ['temporal'])).services;
  assert.equal(status?.state, 'ready');
  assert.equal(status?.address, address);
});

test('a record whose supervisor is gone is not a server', async () => {
  const { root, world, answering } = fixture();
  writeRecord(root, {
    service: 'temporal',
    pid: 99_999_999,
    address: '127.0.0.1:10350',
    startedAt: 'earlier',
  });
  answering.add('127.0.0.1:10350');
  assert.deepEqual(states(await devStatus(world, root, ['temporal'])), [
    'stopped',
  ]);
  // Starting again drops the dead record, so the new task is not ready on the old address.
  await devStart(world, root, ['temporal']);
  assert.equal(existsSync(recordPath(root, 'temporal')), false);
});

test('start --wait returns once every server answers', async () => {
  const { root, world, daemon, clock, serve } = fixture();
  const sleep = world.sleep;
  let polls = 0;
  world.sleep = async (milliseconds) => {
    polls += 1;
    if (polls === 3)
      for (const service of ['temporal', 'playground'] as const) serve(service);
    await sleep(milliseconds);
  };
  const started = clock.now;
  const status = await devStart(world, root, ['temporal', 'playground'], true);
  assert.deepEqual(states(status), ['ready', 'ready']);
  assert.equal(daemon.tasks.length, 2);
  assert.ok(clock.now - started < startWaitMilliseconds);
});

test('start --wait reports a task that ended and gives up at the deadline', async () => {
  const { root, world, daemon, clock } = fixture();
  const sleep = world.sleep;
  world.sleep = async (milliseconds) => {
    const task = daemon.tasks.find(
      (item) => item.label === label('temporal', root),
    );
    if (task !== undefined) {
      task.status = 'Done';
      task.result = { Failed: 1 };
    }
    await sleep(milliseconds);
  };
  const started = clock.now;
  const result = await runDev(
    ['start', 'temporal', 'playground', '--wait', '--json'],
    world,
    root,
  );
  const status = JSON.parse(result.output) as {
    services: { state: string; reason?: string }[];
  };
  assert.equal(result.code, 1);
  assert.deepEqual(states(status), ['failed', 'starting']);
  assert.match(status.services[0]?.reason ?? '', /failed with exit 1/);
  assert.match(status.services[1]?.reason ?? '', /has not answered/);
  assert.ok(clock.now - started >= startWaitMilliseconds);
});

test('a recorded server no task runs is external: start and stop both leave it alone', async () => {
  const { root, world, daemon, serve } = fixture();
  const address = serve('temporal-ui');
  const [status] = (await devStatus(world, root, ['temporal-ui'])).services;
  assert.equal(status?.state, 'external');
  assert.equal(status?.address, address);
  await assert.rejects(devStart(world, root), /Not starting temporal-ui/);
  // The refusal came before any task was added, for any service.
  assert.equal(daemon.tasks.length, 0);
  await assert.rejects(devStop(world, root), /did not start answers at/);
  assert.equal(
    daemon.commands.some((command) => command[0] === 'kill'),
    false,
  );
  assert.equal(existsSync(recordPath(root, 'temporal-ui')), true);
});

test('stop refuses before it signals when another service is external', async () => {
  const { root, world, daemon, serve } = fixture();
  await devStart(world, root, ['temporal']);
  serve('playground');
  await assert.rejects(devStop(world, root), /playground server/);
  assert.equal(daemon.tasks[0]?.status, 'Running');
});

test('something else listening on a derived port is not this checkout’s server', async () => {
  const { root, world, answering } = fixture();
  // No record: a stranger on the port must not block `wt remove`.
  answering.add('127.0.0.1:10350');
  assert.deepEqual(states(await devStop(world, root)), [
    'stopped',
    'stopped',
    'stopped',
  ]);
});

test('stop with nothing running needs no daemon and signals nothing', async () => {
  const { root, world, daemon } = fixture();
  daemon.available = false;
  const result = await runDev(['stop', '--json'], world, root);
  assert.equal(result.code, 0);
  assert.deepEqual(states(JSON.parse(result.output)), [
    'stopped',
    'stopped',
    'stopped',
  ]);
  assert.deepEqual(
    daemon.commands.map((command) => command[0]),
    ['status', 'status'],
  );
  // `start` and `status`, which need the daemon, say so.
  assert.equal((await runDev(['start'], world, root)).code, 1);
  assert.deepEqual(states(await devStatus(world, root)), [
    'unavailable',
    'unavailable',
    'unavailable',
  ]);
});

test('stop asks the supervisor first, then forgets the finished task and its record', async () => {
  const { root, world, daemon, serve, answering } = fixture();
  await devStart(world, root, ['temporal']);
  const address = serve('temporal');
  daemon.onEnd = () => answering.delete(address);
  world.isAlive = (pid) => pid === process.pid;
  const before = daemon.commands.length;
  assert.deepEqual(states(await devStop(world, root, ['temporal'])), [
    'stopped',
  ]);
  const kills = daemon.commands
    .slice(before)
    .filter((command) => command[0] === 'kill');
  assert.deepEqual(kills, [['kill', '--signal', 'SIGTERM', '0']]);
  assert.equal(daemon.tasks.length, 0);
  assert.equal(existsSync(recordPath(root, 'temporal')), false);
});

test('a supervisor that ignores SIGTERM gets Pueue’s kill after the grace period', async () => {
  const { root, world, daemon, clock } = fixture();
  await devStart(world, root, ['playground']);
  daemon.onSignal = () => 'ignore';
  const started = clock.now;
  await devStop(world, root, ['playground']);
  const kills = daemon.commands.filter((command) => command[0] === 'kill');
  assert.deepEqual(kills, [
    ['kill', '--signal', 'SIGTERM', '0'],
    ['kill', '0'],
  ]);
  assert.ok(clock.now - started >= stopGraceMilliseconds);
  assert.equal(daemon.tasks.length, 0);
});

test('a queued task is ended without a signal to a supervisor it never had', async () => {
  const { root, world, daemon } = fixture();
  daemon.seed({
    label: label('temporal', root),
    path: root,
    group: devGroup,
    command: 'x',
    status: 'Queued',
  });
  assert.deepEqual(states(await devStatus(world, root, ['temporal'])), [
    'queued',
  ]);
  await devStop(world, root, ['temporal']);
  assert.deepEqual(
    daemon.commands.filter((command) => command[0] === 'kill'),
    [['kill', '0']],
  );
});

test('start does not report success for a reused task that is paused or stashed', async () => {
  for (const status of ['Paused', 'Stashed'] as const)
    for (const flags of [[], ['--wait']]) {
      const { root, world, daemon } = fixture();
      daemon.seed({
        label: label('playground', root),
        path: root,
        group: devGroup,
        command: 'x',
        status,
      });
      const result = await runDev(
        ['start', 'playground', '--json', ...flags],
        world,
        root,
      );
      assert.equal(result.code, 1);
      assert.match(result.output, /resume it with pueue start 0/);
      // The task is reused, not duplicated.
      assert.equal(daemon.tasks.length, 1);
    }
});

test('stop refuses when the server still answers after its task ended', async () => {
  const { root, world, serve } = fixture();
  await devStart(world, root, ['temporal']);
  serve('temporal');
  await assert.rejects(
    devStop(world, root, ['temporal']),
    /Task 0 ended but a temporal server still answers/,
  );
});

test('stop leaves the services it was not asked about running', async () => {
  const { root, world, daemon } = fixture();
  await devStart(world, root, ['temporal', 'playground']);
  await devStop(world, root, ['playground']);
  assert.deepEqual(
    daemon.tasks.map((task) => [task.label, task.status]),
    [[label('temporal', root), 'Running']],
  );
});

test('two live tasks claiming one service are unavailable, and nothing is signalled', async () => {
  const { root, world, daemon } = fixture();
  for (let index = 0; index < 2; index += 1)
    daemon.seed({
      label: label('temporal', root),
      path: root,
      group: devGroup,
      command: 'x',
      status: 'Running',
    });
  const result = await runDev(['status', 'temporal', '--json'], world, root);
  assert.equal(result.code, 1);
  assert.match(result.output, /tasks 0, 1 all claim temporal/);
  await assert.rejects(devStart(world, root, ['temporal']), /Not starting/);
  await assert.rejects(devStop(world, root, ['temporal']), /Not stopping/);
  assert.equal(
    daemon.commands.some((command) => command[0] === 'kill'),
    false,
  );
});

test('a failed task is reported, then replaced by the next start', async () => {
  const { root, world, daemon } = fixture();
  daemon.seed({
    label: label('temporal', root),
    path: root,
    group: devGroup,
    command: 'x',
    status: 'Done',
    result: { Failed: 7 },
  });
  const [status] = (await devStatus(world, root, ['temporal'])).services;
  assert.equal(status?.state, 'failed');
  assert.match(status?.reason ?? '', /failed with exit 7/);
  await devStart(world, root, ['temporal']);
  assert.deepEqual(
    daemon.tasks.map((task) => [task.id, task.status]),
    [[1, 'Running']],
  );
});

test('the lock refuses a live holder and recovers from a dead one', async () => {
  const { root, world, daemon } = fixture();
  const lock = join(stateDirectory(root), 'dev.lock');
  mkdirSync(lock, { recursive: true });
  writeFileSync(join(lock, 'pid'), String(supervisor));
  const refused = await runDev(['start', 'temporal'], world, root);
  assert.equal(refused.code, 1);
  assert.match(refused.output, /another start or stop holds/);
  assert.equal(daemon.tasks.length, 0);
  // A stop refused by the lock exits 1, which aborts a `wt remove`.
  assert.equal((await runDev(['stop'], world, root)).code, 1);

  writeFileSync(join(lock, 'pid'), '99999999');
  assert.equal((await runDev(['start', 'temporal'], world, root)).code, 0);
  assert.equal(daemon.tasks.length, 1);
  assert.equal(existsSync(lock), false);
});

test('logs reads the owned task’s log and never the raw status', async () => {
  const { root, world, daemon } = fixture();
  assert.equal((await runDev(['logs'], world, root)).code, 1);
  await devStart(world, root, ['temporal']);
  const result = await runDev(['logs', '--lines', '5'], world, root);
  assert.deepEqual(result, { code: 0, output: 'log of 0' });
  assert.deepEqual(daemon.commands.at(-1), ['log', '0', '--lines', '5']);
  assert.equal(result.output.includes('SHOULD_NOT_BE_READ'), false);
});

test('status output never carries a task’s environment', async () => {
  const { root, world } = fixture();
  await devStart(world, root);
  for (const argv of [['status'], ['status', '--json']])
    assert.equal(
      (await runDev(argv, world, root)).output.includes('SHOULD_NOT_BE_READ'),
      false,
    );
});

test('an unknown command, service or option is a usage error', async () => {
  const { root, world } = fixture();
  for (const argv of [
    [],
    ['restart'],
    ['start', 'database'],
    ['stop', '--yes'],
  ])
    await assert.rejects(runDev(argv, world, root), /Usage:/);
  await assert.rejects(
    runDev(['logs', '--lines', '0'], world, root),
    /positive integer/,
  );
});

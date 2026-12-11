import assert from 'node:assert/strict';
import test from 'node:test';
import { FakePueue } from './fake-pueue.ts';
import {
  credentialNames,
  defaultRunner,
  ownedTasks,
  parseStatus,
  Pueue,
  PueueUnavailable,
  taskLabel,
} from './pueue.ts';

test('parseStatus reads every status variant and never keeps the environment', () => {
  const tasks = parseStatus(
    JSON.stringify({
      tasks: {
        '2': {
          id: 2,
          label: 'b',
          path: '/b',
          group: 'g',
          command: 'c',
          envs: { GITHUB_TOKEN: 'secret' },
          status: { Done: { result: { Failed: 3 } } },
        },
        '1': { id: 1, path: '/a', status: { Running: { start: 'now' } } },
        '3': { id: 3, path: '/c', status: 'Locked' },
        '4': { id: 4, path: '/d', status: { Done: { result: 'Killed' } } },
        '5': { id: 5, path: '/e', status: { Invented: {} } },
        bad: { path: '/no-id' },
      },
    }),
  );
  assert.deepEqual(
    tasks.map((task) => [task.id, task.state, task.result?.kind]),
    [
      [1, 'running', undefined],
      [2, 'done', 'failed'],
      [3, 'locked', undefined],
      [4, 'done', 'killed'],
      [5, 'unknown', undefined],
    ],
  );
  assert.equal(JSON.stringify(tasks).includes('secret'), false);
  assert.equal(JSON.stringify(tasks).includes('envs'), false);
});

test('an unreadable status is PueueUnavailable, not an empty task list', () => {
  assert.throws(() => parseStatus('not json'), PueueUnavailable);
  assert.throws(() => parseStatus('{}'), PueueUnavailable);
});

test('a task is owned only when its label and its directory both match', () => {
  const label = taskLabel('dev-temporal', '/checkout');
  const tasks = parseStatus(
    JSON.stringify({
      tasks: {
        '0': { id: 0, label, path: '/checkout', status: { Running: {} } },
        '1': { id: 1, label, path: '/elsewhere', status: { Running: {} } },
        '2': {
          id: 2,
          label: 'by-hand',
          path: '/checkout',
          status: { Running: {} },
        },
      },
    }),
  );
  assert.deepEqual(
    ownedTasks(tasks, label, '/checkout').map((task) => task.id),
    [0],
  );
  assert.notEqual(label, taskLabel('dev-temporal', '/other-checkout'));
  assert.notEqual(label, taskLabel('dev-playground', '/checkout'));
});

test('credential-named variables are unset before pueue add, and SSH_AUTH_SOCK is not', () => {
  const environment = {
    PATH: '/usr/bin',
    SSH_AUTH_SOCK: '/tmp/agent',
    ANTHROPIC_API_KEY: 'x',
    GITHUB_TOKEN: 'x',
    NPM_CONFIG_PASSWORD: 'x',
    CLIENT_SECRET: 'x',
    AWS_CREDENTIAL_FILE: 'x',
    UNSET_TOKEN: undefined,
  };
  assert.deepEqual(credentialNames(environment), [
    'ANTHROPIC_API_KEY',
    'AWS_CREDENTIAL_FILE',
    'CLIENT_SECRET',
    'GITHUB_TOKEN',
    'NPM_CONFIG_PASSWORD',
  ]);
  const daemon = new FakePueue();
  const pueue = new Pueue((command) => daemon.run(command));
  const id = pueue.addTask({
    group: 'g',
    label: 'l',
    workingDirectory: '/checkout',
    command: 'exec node serve.ts',
    environment,
  });
  assert.equal(daemon.tasks[id]?.unset.includes('GITHUB_TOKEN'), true);
  assert.equal(daemon.tasks[id]?.unset.includes('SSH_AUTH_SOCK'), false);
});

test('ensureGroup creates the group once and always sets it to unlimited', () => {
  const daemon = new FakePueue();
  const pueue = new Pueue((command) => daemon.run(command));
  pueue.ensureGroup('sempiternal-dev');
  pueue.ensureGroup('sempiternal-dev');
  assert.equal(daemon.groups['sempiternal-dev'], 0);
  assert.equal(
    daemon.commands.filter((command) => command[0] === 'group').length,
    1,
  );
});

test('a missing program and a stopped daemon are both PueueUnavailable', () => {
  const missing = new Pueue((command) =>
    defaultRunner(['sempiternal-no-such-program', ...command.slice(1)]),
  );
  assert.throws(() => missing.tasks(), /could not run/);
  const daemon = new FakePueue();
  daemon.available = false;
  assert.throws(
    () => new Pueue((command) => daemon.run(command)).tasks(),
    PueueUnavailable,
  );
});

import { EventEmitter } from 'node:events';
import { expect, test } from 'vitest';
import { bindStdinLifetime } from '../../src/lib/server/parent-lifetime.js';

function fakeProcess(environment: Record<string, string | undefined>) {
  const stdin = Object.assign(new EventEmitter(), {
    unreferenced: false,
    resume: () => stdin,
    unref: () => {
      stdin.unreferenced = true;
    },
  });
  const signals: string[] = [];
  return {
    target: {
      env: environment,
      pid: 42,
      stdin,
      kill: (pid: number, signal: 'SIGTERM') =>
        signals.push(`${pid}:${signal}`),
    },
    stdin,
    signals,
  };
}

test('without the launcher variable, a closed stdin does not end the app', () => {
  const { target, stdin, signals } = fakeProcess({});
  expect(bindStdinLifetime(target)).toBe(false);
  stdin.emit('end');
  expect(signals).toEqual([]);
});

test('under the launcher, stdin closing sends SIGTERM to the app once', () => {
  const { target, stdin, signals } = fakeProcess({
    TEMPORAL_UI_STDIN_LIFETIME: '1',
  });
  expect(bindStdinLifetime(target)).toBe(true);
  // A referenced pipe would keep the app running after SIGTERM until the CLI closed it.
  expect(stdin.unreferenced).toBe(true);
  stdin.emit('end');
  stdin.emit('close');
  expect(signals).toEqual(['42:SIGTERM']);
});

import { beforeEach, expect, test } from 'vitest';
import {
  tabCommandHistory,
  tabCommandHistoryKey,
  type TabCommand,
} from '../../../src/pages/command-journal/tab-command-history.svelte.js';

const store = new Map<string, string>();
Object.defineProperty(globalThis, 'sessionStorage', {
  configurable: true,
  value: {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
  },
});

const command = (id: string, extra: Partial<TabCommand> = {}): TabCommand => ({
  id,
  at: 1,
  connectionId: 'local',
  operation: 'workflow.signal',
  title: `Signal ${id}`,
  status: 'success',
  ...extra,
});

beforeEach(() => {
  store.clear();
  tabCommandHistory.clear();
});

test('a recorded command survives a reload of the tab through sessionStorage', () => {
  tabCommandHistory.record(command('a'));
  const stored = store.get(tabCommandHistoryKey);
  expect(stored).toContain('Signal a');
  tabCommandHistory.clear();
  store.set(tabCommandHistoryKey, stored ?? '');
  tabCommandHistory.load();
  expect(tabCommandHistory.commands.map((entry) => entry.id)).toEqual(['a']);
});

test('recording the same id replaces the pending command with its outcome', () => {
  tabCommandHistory.record(command('a', { status: 'pending' }));
  tabCommandHistory.record(command('a'));
  expect(tabCommandHistory.commands).toHaveLength(1);
  expect(tabCommandHistory.commands[0]?.status).toBe('success');
});

test('stored values that are not commands are ignored', () => {
  tabCommandHistory.clear();
  store.set(
    tabCommandHistoryKey,
    JSON.stringify([
      { id: 1 },
      command('ok'),
      { ...command('bad'), receipt: { operation: 'nope' } },
    ]),
  );
  tabCommandHistory.load();
  expect(tabCommandHistory.commands.map((entry) => entry.id)).toEqual(['ok']);
});

import { describe, expect, test } from 'vitest';
import {
  canReviewDelete,
  formatRetention,
  stateWord,
  toNamespaceRows,
} from '../../../src/pages/namespaces/namespace-rows.js';

const entry = (
  name: string,
  overrides: Record<string, unknown> = {},
  state: Parameters<typeof stateWord>[0] = 'registered',
) =>
  ({
    namespaceInfo: {
      id: `id-${name}`,
      name,
      description: '',
      ownerEmail: '',
      state,
      stateCode: 1,
    },
    isGlobal: false,
    historyArchival: { state: 'disabled', stateCode: 1 },
    visibilityArchival: { state: 'disabled', stateCode: 1 },
    retention: { seconds: String(3 * 86_400), nanos: 0 },
    observation: {},
    ...overrides,
  }) as never;

describe('namespace rows', () => {
  test('server states become the words the page uses', () => {
    expect(stateWord('registered')).toBe('Registered');
    expect(stateWord('deleted')).toBe('Deleting');
    expect(stateWord('deprecated')).toBe('Deprecated');
    expect(stateWord('unspecified')).toBe('Unknown');
    expect(stateWord('unknown')).toBe('Unknown');
  });

  test('retention uses the largest unit that divides it exactly', () => {
    const seconds = (value: number) => ({ seconds: String(value), nanos: 0 });
    expect(formatRetention(seconds(86_400))).toBe('1 day');
    expect(formatRetention(seconds(3 * 86_400))).toBe('3 days');
    expect(formatRetention(seconds(36 * 3600))).toBe('36 hours');
    expect(formatRetention(seconds(90))).toBe('90 seconds');
    expect(formatRetention(undefined)).toBe('Not reported');
  });

  test('archival is on only when the server says enabled, and carries its address', () => {
    const [off, on, unreported] = toNamespaceRows([
      entry('a'),
      entry('b', {
        historyArchival: {
          state: 'enabled',
          stateCode: 2,
          uri: 'file://archive/b',
        },
      }),
      entry('c', { historyArchival: { state: 'unspecified', stateCode: 0 } }),
    ]);
    expect(off).toMatchObject({ archival: 'off', archivalUri: '' });
    expect(on).toMatchObject({
      archival: 'on',
      archivalUri: 'file://archive/b',
    });
    expect(unreported).toMatchObject({ archival: 'not-reported' });
  });

  test('rows are sorted by name and only a namespace that is not going can be reviewed', () => {
    const rows = toNamespaceRows([
      entry('orders'),
      entry('legacy', {}, 'deleted'),
      entry('default'),
      entry('lab', {}, 'deprecated'),
      entry('mystery', {}, 'unknown'),
    ]);
    expect(rows.map((row) => row.name)).toEqual([
      'default',
      'lab',
      'legacy',
      'mystery',
      'orders',
    ]);
    expect(rows.map(canReviewDelete)).toEqual([true, true, false, false, true]);
  });
});

import { describe, expect, it } from 'vitest';
import {
  durationText,
  parseVersion,
  pinnedVersions,
  queryEquals,
  rowAttribute,
  rowDuration,
  shortRun,
  statusWord,
  toRow,
  type SearchEntry,
} from '../../../src/pages/executions/lib/execution-rows.js';

const payload = (value: unknown) => ({
  metadata: { encoding: btoa('json/plain') },
  data: btoa(JSON.stringify(value)),
});
const entryWith = (attributes: Record<string, unknown>): SearchEntry =>
  ({
    execution: {
      kind: 'workflow-execution',
      connectionId: 'local',
      namespace: 'orders',
      workflowId: 'order-1',
      runId: '00000000-0000-4000-8000-000000abcdef',
    },
    status: 'running',
    statusCode: 1,
    workflowType: 'order',
    startTime: { seconds: '1000', nanos: 0 },
    observation: {
      searchAttributes: {
        indexedFields: Object.fromEntries(
          Object.entries(attributes).map(([name, value]) => [
            name,
            payload(value),
          ]),
        ),
      },
    },
  }) as SearchEntry;

describe('status words', () => {
  it('names every status the way the page does and falls back to Unknown', () => {
    expect(statusWord('continued-as-new')).toBe('Continued as new');
    expect(statusWord('timed-out')).toBe('Timed out');
    expect(statusWord('running')).toBe('Running');
    expect(statusWord('unspecified')).toBe('Unknown');
    expect(statusWord('unknown')).toBe('Unknown');
    expect(statusWord('constructor')).toBe('Unknown');
  });
});

describe('durations', () => {
  it('writes a length of time at the scale it has', () => {
    expect(durationText(250)).toBe('250 ms');
    expect(durationText(2400)).toBe('2.40 s');
    expect(durationText(26_000)).toBe('26.0 s');
    expect(durationText(14 * 60_000)).toBe('14 min');
    expect(durationText(3 * 3_600_000)).toBe('3 h');
    expect(durationText(6 * 86_400_000)).toBe('6 days');
    expect(durationText(-5)).toBe('');
  });

  it('measures a closed run from start to close and an open run up to now', () => {
    const closed = {
      startTime: { seconds: '100', nanos: 0 },
      closeTime: { seconds: '112', nanos: 0 },
    };
    expect(rowDuration(closed, 0)).toBe('12.0 s');
    const open = { startTime: { seconds: '100', nanos: 0 } };
    expect(rowDuration(open, 220_000)).toBe('2 min');
    expect(rowDuration({}, 220_000)).toBe('');
  });
});

describe('row model', () => {
  it('names a run by its last six characters and keys it by its exact reference', () => {
    const row = toRow(entryWith({}), 2_000_000);
    expect(row.run).toBe('…abcdef');
    expect(shortRun('x'.repeat(30) + '123456')).toBe('…123456');
    expect(row.status).toBe('Running');
    expect(row.id).toContain('order-1');
    expect(row.id).toContain('00000000-0000-4000-8000-000000abcdef');
  });
});

describe('Search Attributes read off a row', () => {
  it('decodes a json/plain payload and ignores one it cannot read', () => {
    const entry = entryWith({ TemporalScheduledById: 'nightly' });
    expect(rowAttribute(entry, 'TemporalScheduledById')).toBe('nightly');
    expect(rowAttribute(entry, 'Missing')).toBeUndefined();
    expect(rowAttribute({ observation: {} }, 'X')).toBeUndefined();
    const binary = {
      observation: {
        searchAttributes: {
          indexedFields: {
            X: {
              metadata: { encoding: btoa('binary/protobuf') },
              data: btoa('q'),
            },
          },
        },
      },
    };
    expect(rowAttribute(binary, 'X')).toBeUndefined();
  });

  it('lists each pinned version once, in row order, split at the last colon', () => {
    const rows = [
      entryWith({ TemporalWorkerDeploymentVersion: 'orders:2026.11.06' }),
      entryWith({ TemporalWorkerDeploymentVersion: 'orders:2026.11.20' }),
      entryWith({ TemporalWorkerDeploymentVersion: 'orders:2026.11.06' }),
      entryWith({ TemporalWorkerDeploymentVersion: 'no-build' }),
      entryWith({}),
    ];
    expect(pinnedVersions(rows)).toEqual([
      { deployment: 'orders', build: '2026.11.06' },
      { deployment: 'orders', build: '2026.11.20' },
    ]);
    expect(parseVersion('team:orders:7')).toEqual({
      deployment: 'team:orders',
      build: '7',
    });
    expect(parseVersion(':7')).toBeUndefined();
    expect(parseVersion('orders:')).toBeUndefined();
  });
});

describe('queryEquals', () => {
  it('reads the value a query compares an attribute to, in either quote', () => {
    expect(
      queryEquals("TemporalScheduledById = 'nightly'", 'TemporalScheduledById'),
    ).toBe('nightly');
    expect(
      queryEquals('temporalscheduledbyid="a b"', 'TemporalScheduledById'),
    ).toBe('a b');
    expect(queryEquals("X = 'it\\'s'", 'X')).toBe("it's");
    expect(queryEquals("Other = 'x'", 'TemporalScheduledById')).toBeUndefined();
    expect(
      queryEquals("NotTemporalScheduledById = 'x'", 'TemporalScheduledById'),
    ).toBeUndefined();
  });
});

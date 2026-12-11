import { describe, expect, test } from 'vitest';
import type { WireRecord } from 'sempiternal-web';
import {
  lastKnownWorker,
  matchWorker,
  pollerFacts,
  pollerRows,
  type ListedWorker,
} from '../../../src/pages/task-queue/lib/pollers.js';

const poller = (identity: string, build?: string, ago = 1) => ({
  identity,
  lastAccessTime: { seconds: String(1000 - ago), nanos: 0 },
  ratePerSecond: 100_000,
  observation: (build === undefined
    ? {}
    : {
        deploymentOptions: { deploymentName: 'orders', buildId: build },
      }) as WireRecord,
});
const worker = (
  key: string,
  identity: string,
  build?: string,
  startedAt = 0,
): ListedWorker => ({
  workerInstanceKey: key,
  workerIdentity: identity,
  build,
  startedAt,
});

describe('which worker a poller is', () => {
  const workers = [
    worker('lab-1', 'worker@lab', '2026.11.20'),
    worker('lab-2', 'worker@lab', '2026.11.13'),
  ];
  test('the build tells apart two workers that share an identity', () => {
    expect(
      matchWorker(poller('worker@lab', '2026.11.20'), workers)
        ?.workerInstanceKey,
    ).toBe('lab-1');
    expect(
      matchWorker(poller('worker@lab', '2026.11.13'), workers)
        ?.workerInstanceKey,
    ).toBe('lab-2');
  });

  test('a poller two workers could be is linked to neither', () => {
    expect(matchWorker(poller('worker@lab'), workers)).toBeUndefined();
    expect(
      matchWorker(poller('nobody@host', '2026.11.20'), workers),
    ).toBeUndefined();
  });

  test('the rows put the most recent poll first, and name a key only where it is known', () => {
    const rows = pollerRows(
      [
        poller('other@host', undefined, 9),
        poller('worker@lab', '2026.11.20', 1),
      ],
      workers,
      1_000_000,
    );
    expect(rows.map((row) => row.header)).toEqual(['lab-1', 'other@host']);
    expect(rows[0]?.identity).toBe('worker@lab');
    expect(rows[1]?.identity).toBeUndefined();
    expect(rows[0]?.lastPoll).toBe('1 s ago');
  });
});

describe('the pollers of a queue', () => {
  test('the newest poll is the one that counts', () => {
    expect(
      pollerFacts([poller('a', undefined, 9), poller('b', undefined, 2)]),
    ).toEqual({
      count: 2,
      lastPollAt: 998_000,
    });
    expect(pollerFacts([])).toEqual({ count: 0, lastPollAt: undefined });
  });

  test('the last known worker is the one that started most recently', () => {
    expect(
      lastKnownWorker([
        worker('old', 'a', undefined, 1),
        worker('new', 'b', undefined, 9),
      ])?.workerInstanceKey,
    ).toBe('new');
    expect(lastKnownWorker([])).toBeUndefined();
  });
});

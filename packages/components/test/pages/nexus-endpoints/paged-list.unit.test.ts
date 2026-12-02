import { describe, expect, test } from 'vitest';
import { createPagedList } from '../../../src/pages/nexus-endpoints/resources/paged-list.svelte.js';
import { failure, scriptedTransport } from './support.js';

const transport = scriptedTransport({}).transport;

describe('createPagedList', () => {
  test('reads every page in order and stops when no cursor comes back', async () => {
    const cursors: (string | undefined)[] = [];
    const list = createPagedList<number>({
      operationId: 'x.list',
      transport: () => transport,
      readPage: async (_, cursor) => {
        cursors.push(cursor);
        return cursor === undefined
          ? { entries: [1, 2], cursor: 'b' }
          : cursor === 'b'
            ? { entries: [3], cursor: 'c' }
            : { entries: [4] };
      },
    });
    await list.load();
    expect(list.entries).toEqual([1, 2, 3, 4]);
    expect(cursors).toEqual([undefined, 'b', 'c']);
    expect(list.status).toBe('ready');
    expect(list.pagesRead).toBe(3);
  });

  test('a failing follow-up page keeps the entries already read and never re-reads that cursor', async () => {
    const cursors: (string | undefined)[] = [];
    const list = createPagedList<number>({
      operationId: 'cluster.list',
      transport: () => transport,
      readPage: async (_, cursor) => {
        cursors.push(cursor);
        if (cursor === undefined) return { entries: [1, 2], cursor: 'same' };
        throw failure('INVALID_RESPONSE', 'cluster.list', 'did not advance');
      },
    });
    await list.load();
    expect(list.status).toBe('failed');
    expect(list.error?.code).toBe('INVALID_RESPONSE');
    expect(list.entries).toEqual([1, 2]);
    expect(cursors).toEqual([undefined, 'same']);
  });

  test('a first page that fails leaves nothing to show', async () => {
    const list = createPagedList<number>({
      operationId: 'x.list',
      transport: () => transport,
      readPage: async () => {
        throw failure('UNAVAILABLE', 'x.list', 'down');
      },
    });
    await list.load();
    expect(list.status).toBe('failed');
    expect(list.entries).toEqual([]);
  });

  test('a refusal of access wipes the entries a later page had kept', async () => {
    const list = createPagedList<number>({
      operationId: 'x.list',
      transport: () => transport,
      readPage: async (_, cursor) => {
        if (cursor === undefined) return { entries: [1], cursor: 'b' };
        throw failure('FORBIDDEN', 'x.list', 'no');
      },
    });
    await list.load();
    expect(list.entries).toEqual([]);
    expect(list.error?.code).toBe('FORBIDDEN');
  });

  test('a list that never ends stops at the page ceiling and says it was cut short', async () => {
    let pages = 0;
    const list = createPagedList<number>({
      operationId: 'x.list',
      transport: () => transport,
      maximumPages: 3,
      readPage: async () => ({ entries: [(pages += 1)], cursor: `c${pages}` }),
    });
    await list.load();
    expect(list.entries).toEqual([1, 2, 3]);
    expect(list.truncated).toBe(true);
    expect(list.status).toBe('ready');
  });

  test('a newer load supersedes an older one that settles late', async () => {
    let release: (() => void) | undefined;
    let call = 0;
    const list = createPagedList<string>({
      operationId: 'x.list',
      transport: () => transport,
      readPage: async () => {
        call += 1;
        if (call === 1)
          await new Promise<void>((resolve) => (release = resolve));
        return { entries: [call === 1 ? 'old' : 'new'] };
      },
    });
    const first = list.load();
    await list.load();
    release?.();
    await first;
    expect(list.entries).toEqual(['new']);
  });
});

describe('createPagedList disposal', () => {
  test('disposing forgets the rows read, so a new scope never shows the old one', async () => {
    const list = createPagedList<number>({
      operationId: 'x.list',
      transport: () => transport,
      readPage: async () => ({ entries: [1, 2] }),
    });
    await list.load();
    expect(list.entries).toEqual([1, 2]);
    list.dispose();
    expect(list.entries).toEqual([]);
    expect(list.status).toBe('idle');
  });
});

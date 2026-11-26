import { describe, expect, it } from 'vitest';
import {
  batchSelectionHref,
  batchSelectionParameter,
  decodeBatchSelection,
  encodeBatchSelection,
  exceedsBatchLimit,
  maximumBatchSelection,
} from '../../../src/lib/batch-selection.js';

describe('batch selection', () => {
  it('round-trips plain ids in order', () => {
    const ids = ['order-1', 'order-2', 'order-3'];
    expect(decodeBatchSelection(encodeBatchSelection(ids))).toEqual(ids);
  });

  it('round-trips ids holding a slash, a percent sign, a space, ampersand, equals and non-ASCII characters', () => {
    const ids = [
      'orders/2026/11',
      '100%',
      '%2F already encoded',
      'a b',
      'k=v&x=y',
      'bestellung-ünïcødé',
      '注文-1',
      '🙂',
      "it's",
    ];
    expect(decodeBatchSelection(encodeBatchSelection(ids))).toEqual(ids);
  });

  it('round-trips through a full href and URL parsing', () => {
    const ids = ['a/b', '50%', 'ü'];
    const href = batchSelectionHref(
      '/connections/local/namespaces/default/batches',
      ids,
    );
    const url = new URL(href, 'http://localhost');
    expect(url.pathname).toBe('/connections/local/namespaces/default/batches');
    expect(decodeBatchSelection(url.searchParams)).toEqual(ids);
  });

  it('appends with an ampersand when the href already has a query', () => {
    const href = batchSelectionHref('/batches?tab=new', ['a']);
    expect(href).toBe(`/batches?tab=new&${batchSelectionParameter}=a`);
  });

  it('leaves the href alone when nothing is selected', () => {
    expect(batchSelectionHref('/batches', [])).toBe('/batches');
    expect(decodeBatchSelection('')).toEqual([]);
  });

  it('cuts the selection at the cap, keeping the first ids', () => {
    const ids = Array.from({ length: 130 }, (_, index) => `workflow-${index}`);
    expect(exceedsBatchLimit(ids)).toBe(true);
    const decoded = decodeBatchSelection(encodeBatchSelection(ids));
    expect(decoded).toHaveLength(maximumBatchSelection);
    expect(decoded).toEqual(ids.slice(0, maximumBatchSelection));
  });

  it('keeps exactly the cap without calling it an overflow', () => {
    const ids = Array.from({ length: 100 }, (_, index) => `w-${index}`);
    expect(exceedsBatchLimit(ids)).toBe(false);
    expect(decodeBatchSelection(encodeBatchSelection(ids))).toEqual(ids);
  });

  it('counts a repeated id once', () => {
    expect(decodeBatchSelection(encodeBatchSelection(['a', 'b', 'a']))).toEqual(
      ['a', 'b'],
    );
  });

  it('bounds a hand-written address as well', () => {
    const query = Array.from(
      { length: 150 },
      (_, index) => `${batchSelectionParameter}=w${index}`,
    ).join('&');
    expect(decodeBatchSelection(`?${query}`)).toHaveLength(100);
  });

  it('skips empty ids', () => {
    expect(
      decodeBatchSelection(
        `${batchSelectionParameter}=&${batchSelectionParameter}=a`,
      ),
    ).toEqual(['a']);
  });
});

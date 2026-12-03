import { describe, expect, test } from 'vitest';
import {
  backfillRequest,
  backfillWindows,
  deleteRequest,
  maximumBackfill,
  patchRequest,
  reviewCopy,
} from '../../../src/pages/schedules/lib/schedule-requests.js';

const target = { namespace: 'default', scheduleId: 'nightly' };
const day = 86_400_000;

describe('the windows of a backfill', () => {
  test('a window of at most a day is one window, with whole seconds', () => {
    const [only, ...rest] = backfillWindows(60_000, 60_000 + 3_600_000);
    expect(rest).toEqual([]);
    expect(only).toEqual({
      start: { seconds: '60', nanos: 0 },
      end: { seconds: '3660', nanos: 0 },
    });
  });

  test('a longer window is cut into days, each at most 24 hours, covering it exactly', () => {
    const start = Date.parse('2026-11-17T00:00:00Z');
    const end = Date.parse('2026-11-19T12:00:00Z');
    const windows = backfillWindows(start, end);
    expect(windows).toHaveLength(3);
    for (const window of windows)
      expect(
        Number(window.end.seconds) - Number(window.start.seconds),
      ).toBeLessThanOrEqual(86_400);
    expect(Number(windows[0]?.start.seconds)).toBe(start / 1000);
    expect(Number(windows[2]?.end.seconds)).toBe(end / 1000);
    for (let index = 1; index < windows.length; index += 1)
      expect(windows[index]?.start).toEqual(windows[index - 1]?.end);
  });

  test('the longest backfill is three days, which is three windows', () => {
    expect(maximumBackfill).toBe(3 * day);
    expect(backfillWindows(0, maximumBackfill)).toHaveLength(3);
  });
});

describe('the requests', () => {
  test('a trigger carries no note and a pause or resume carries one that names the page', () => {
    expect(patchRequest('trigger', target, 'id-1').input.change).toEqual({
      type: 'trigger',
    });
    for (const kind of ['pause', 'resume'] as const) {
      const change = patchRequest(kind, target, 'id-1').input.change;
      expect(change).toMatchObject({ type: kind });
      expect('note' in change && change.note).toContain('Temporal UI');
    }
  });

  test('a backfill sends every window with the chosen overlap policy and the same request id', () => {
    const request = backfillRequest(
      target,
      'id-2',
      { start: 0, end: 2 * day },
      'buffer-all',
    );
    expect(request.operation).toBe('schedule.patch');
    expect(request.input.requestId).toBe('id-2');
    const change = request.input.change;
    expect(change.type).toBe('backfill');
    if (change.type !== 'backfill') return;
    expect(change.windows).toHaveLength(2);
    expect(
      change.windows.every((window) => window.overlap === 'buffer-all'),
    ).toBe(true);
  });

  test('a delete names the schedule and nothing else', () => {
    expect(deleteRequest(target)).toEqual({
      operation: 'schedule.delete',
      input: target,
    });
  });
});

describe('what a review says', () => {
  test('only a delete says it cannot be undone', () => {
    const delete_ = reviewCopy('delete', { paused: false, overlap: 'Skip' });
    expect(delete_.effects.join(' ')).toContain('Cannot be undone.');
    for (const kind of ['trigger', 'pause', 'resume', 'backfill'] as const)
      expect(
        reviewCopy(kind, { paused: false, overlap: 'Skip' }).effects.join(' '),
      ).not.toContain('Cannot be undone');
  });

  test('a paused schedule says nothing would have started, and a trigger names the overlap policy', () => {
    expect(
      reviewCopy('delete', { paused: true, overlap: 'Skip' }).effects.join(' '),
    ).toContain('nothing would have started');
    expect(
      reviewCopy('trigger', {
        paused: false,
        overlap: 'Buffer one',
      }).effects.join(' '),
    ).toContain('Buffer one applies');
  });
});

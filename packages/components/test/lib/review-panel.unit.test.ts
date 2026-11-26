import { describe, expect, test } from 'vitest';
import {
  holdReviewPanel,
  reviewPanel,
} from '../../src/lib/review-panel.svelte.js';

describe('reviewPanel', () => {
  test('is open while any review holds it and closed once the last one lets go', () => {
    expect(reviewPanel.open).toBe(false);
    const first = holdReviewPanel();
    expect(reviewPanel.open).toBe(true);
    first();
    expect(reviewPanel.open).toBe(false);
  });

  test('stays open when one review replaces another, whichever order they mount and let go in', () => {
    const old = holdReviewPanel();
    // Switching rows mounts the new review before the old one lets go.
    const next = holdReviewPanel();
    old();
    expect(reviewPanel.open).toBe(true);
    next();
    expect(reviewPanel.open).toBe(false);
  });

  test('letting go twice does not release another review', () => {
    const one = holdReviewPanel();
    const other = holdReviewPanel();
    one();
    one();
    expect(reviewPanel.open).toBe(true);
    other();
    expect(reviewPanel.open).toBe(false);
  });
});

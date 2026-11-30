import { expect, test } from '@playwright/test';
import {
  expectSweepHeld,
  sweepWidths,
  type ListMeasure,
} from '../../fixtures/shared/list-placeholder.ts';

// Negative controls for the width sweep every list placeholder spec runs: it must pass when the
// placeholder and the loaded list agree at every width, and fail, naming the width, where a header
// or the list's height has moved.
const measure = (overrides: Partial<ListMeasure> = {}): ListMeasure => ({
  top: 164,
  height: 145,
  headers: [
    { label: 'Schedule', left: 16 },
    { label: 'When', left: 225 },
  ],
  stacked: [],
  ...overrides,
});
const same = sweepWidths.map((width) => ({
  width,
  loading: measure(),
  loaded: measure(),
}));

test('the sweep covers every 20px from 360 to 1400', () => {
  expect(sweepWidths[0]).toBe(360);
  expect(sweepWidths.at(-1)).toBe(1400);
  expect(sweepWidths).toHaveLength(53);
});

test('the sweep passes where the placeholder and the loaded list agree at every width', () => {
  expectSweepHeld(same);
});

test('the sweep fails, naming the width, where a header has moved by more than 2px', () => {
  const moved = same.map((held) =>
    held.width === 680
      ? {
          ...held,
          loaded: measure({
            headers: [
              { label: 'Schedule', left: 16 },
              { label: 'When', left: 178 },
            ],
          }),
        }
      : held,
  );
  expect(() => expectSweepHeld(moved)).toThrow(/680px: When sits at x=225/);
});

test('the sweep fails where the list is taller loaded than it was loading', () => {
  const taller = same.map((held) =>
    held.width === 960
      ? { ...held, loaded: measure({ height: 202 }) }
      : held,
  );
  expect(() => expectSweepHeld(taller)).toThrow(/960px: the list is 145px/);
});

test('the sweep tolerates the 2px a pixel of rounding can move a header by', () => {
  const rounded = same.map((held) => ({
    ...held,
    loaded: measure({
      headers: [
        { label: 'Schedule', left: 16 },
        { label: 'When', left: 227 },
      ],
    }),
  }));
  expectSweepHeld(rounded);
});

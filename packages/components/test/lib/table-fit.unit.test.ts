import { expect, test } from 'vitest';
import { lengthOf, type Knots } from '../../src/lib/table-fit.js';

/** Reads the CSS length the way a browser would at a container of `width` pixels. */
function evaluate(length: string, width: number): number {
  const expression = length
    .replace(/^calc\(/, '(')
    .replaceAll('100cqw', String(width))
    .replaceAll('px', '')
    .replace(
      /clamp\(([^,]+),([^,]+),([^)]+)\)/g,
      (_, low: string, value: string, high: string) =>
        `Math.min(Math.max(${low},${value}),${high})`,
    );
  return Function(`return ${expression}`)() as number;
}

/** The straight-line reading of the same knots, which the CSS length has to agree with. */
function interpolate(knots: Knots, width: number): number {
  const first = knots[0]!;
  const last = knots[knots.length - 1]!;
  if (width <= first[0]) return first[1];
  if (width >= last[0]) return last[1];
  for (let index = 0; index < knots.length - 1; index += 1) {
    const [from, start] = knots[index]!;
    const [to, end] = knots[index + 1]!;
    if (width >= from && width <= to)
      return start + ((end - start) * (width - from)) / (to - from);
  }
  throw new Error('unreachable');
}

test('a single knot is a constant length', () => {
  expect(lengthOf([[640, 219.41]])).toBe('calc(219.41px)');
});

test('no knots leave the width to the table', () => {
  expect(lengthOf([])).toBe('auto');
});

test('a length agrees with the straight lines between its knots at every width', () => {
  const knots: Knots = [
    [790, 133.44],
    [846, 168.22],
    [1010, 120],
  ];
  for (const width of [600, 790, 800, 846, 900, 1010, 1100])
    expect(evaluate(lengthOf(knots), width)).toBeCloseTo(
      interpolate(knots, width),
      3,
    );
});

test('a row that stops wrapping drops by the line it loses across its two knots', () => {
  const knots: Knots = [
    [640, 56.03],
    [680, 56.03],
    [682, 36.52],
  ];
  expect(evaluate(lengthOf(knots), 660)).toBeCloseTo(56.03, 3);
  expect(evaluate(lengthOf(knots), 681)).toBeCloseTo(46.275, 3);
  expect(evaluate(lengthOf(knots), 700)).toBeCloseTo(36.52, 3);
});

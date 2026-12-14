import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Frontier from '../../src/components/run/frontier.svelte';

// Forty signals spread evenly over a run, closer together than a tick's room, so the chart has to
// put neighbours in different rows, and ticks that share a row stand only a little apart.
const marks = Array.from({ length: 40 }, (_, index) => ({
  eventId: String(index + 2),
  label: `Signal ${index + 1}`,
  at: index * 25,
}));

test('two ticks in one row of the chart never share a hit region, so a press meant for one is never taken by the other', async () => {
  const screen = await render(Frontier, {
    items: [
      {
        key: 'activity:1',
        kind: 'activity',
        name: 'chargeCard',
        from: 0,
        to: 1000,
        startedAt: undefined,
        attempt: undefined,
        outcome: 'completed',
        openingEventId: '1',
      },
    ],
    marks,
  });
  const regions = [
    ...screen.container.querySelectorAll<SVGRectElement>('.mark > rect'),
  ].map((rect) => rect.getBoundingClientRect());
  expect(regions).toHaveLength(marks.length);
  const rows = new Map<number, DOMRect[]>();
  for (const region of regions) {
    const row = rows.get(Math.round(region.top)) ?? [];
    row.push(region);
    rows.set(Math.round(region.top), row);
  }
  // More than one tick shares a row, or the check below would have nothing to compare.
  expect([...rows.values()].some((row) => row.length > 1)).toBe(true);
  for (const row of rows.values()) {
    row.sort((a, b) => a.left - b.left);
    for (let index = 1; index < row.length; index += 1)
      expect(row[index]!.left).toBeGreaterThanOrEqual(
        row[index - 1]!.right - 0.5,
      );
  }
});

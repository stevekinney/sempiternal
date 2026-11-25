import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { createRawSnippet } from 'svelte';
import FitTable from '../../src/components/fit-table.svelte';

const rows = [{ id: 'one', name: 'orders', action: 'Delete' }];

test('a controls column passes Cinder its controls marking', async () => {
  const screen = await render(FitTable, {
    caption: 'Namespaces',
    columns: [
      { key: 'name', label: 'Name', rowHeader: true },
      { key: 'action', label: 'Action', controls: 'fit' },
    ],
    rows,
  });
  const cells = screen.container.querySelectorAll('tbody td, tbody th');
  expect(cells[0]?.hasAttribute('data-cinder-controls')).toBe(false);
  expect(cells[1]?.getAttribute('data-cinder-controls')).toBe('fit');
});

test('a column without controls stays a plain cell', async () => {
  const screen = await render(FitTable, {
    caption: 'Namespaces',
    columns: [{ key: 'name', label: 'Name' }],
    rows,
  });
  expect(
    screen.container
      .querySelector('tbody td')
      ?.hasAttribute('data-cinder-controls'),
  ).toBe(false);
});

test('a monospace column that links keeps its link and sets the value in the monospace face', async () => {
  const screen = await render(FitTable, {
    caption: 'Task Queues',
    columns: [
      { key: 'name', label: 'Task Queue', rowHeader: true, monospace: true },
    ],
    rows: [{ id: 'one', name: 'orders', nameHref: '/queues/orders' }],
  });
  const link = screen.container.querySelector('tbody a');
  expect(link?.getAttribute('href')).toBe('/queues/orders');
  const value = link?.querySelector('code');
  expect(value?.textContent?.trim()).toBe('orders');
  expect(getComputedStyle(value as Element).fontFamily).toMatch(/mono/i);
});

const reviewSnippet = createRawSnippet(() => ({
  render: () => '<p>Review of payments</p>',
}));

test('the linked row is one continuous fill on the row, not on each stacked cell', async () => {
  const screen = await render(FitTable, {
    caption: 'Endpoints',
    columns: [
      { key: 'name', label: 'Name', rowHeader: true },
      { key: 'target', label: 'Handled by' },
      { key: 'version', label: 'Version' },
      { key: 'action', label: 'Actions', controls: 'fit' },
    ],
    rows: [
      {
        id: 'one',
        name: 'payments',
        target: 'billing',
        version: '3',
        action: 'Delete',
      },
      {
        id: 'two',
        name: 'refunds',
        target: 'billing',
        version: '1',
        action: 'Delete',
      },
    ],
    linkedId: 'one',
  });
  const wrapper = screen.container.querySelector('.fit') as HTMLElement;
  wrapper.style.inlineSize = '358px';
  await expect
    .poll(() => screen.container.querySelector('table[data-cinder-stacked]'))
    .not.toBeNull();
  const row = screen.container.querySelector('tr[data-linked]') as HTMLElement;
  const rowFill = getComputedStyle(row).backgroundColor;
  expect(rowFill).not.toBe('rgba(0, 0, 0, 0)');
  for (const cell of row.querySelectorAll('td, th')) {
    expect(getComputedStyle(cell).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  }
  const other = screen.container.querySelectorAll('tbody tr')[1] as HTMLElement;
  expect(getComputedStyle(other).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  // The row is as wide as every other. It has a surface, so its text steps in one space-3 step
  // (12px) off the tint's edge, while a plain row's text stays on the heading's edge.
  const rowBox = row.getBoundingClientRect();
  const otherBox = other.getBoundingClientRect();
  expect(rowBox.width).toBeCloseTo(otherBox.width, 0);
  expect(rowBox.left).toBeCloseTo(otherBox.left, 0);
  const text = row.querySelector('th, td')?.getBoundingClientRect();
  expect(text?.left).toBeCloseTo(otherBox.left + 12, 0);
  const plain = other.querySelector('th, td')?.getBoundingClientRect();
  expect(plain?.left).toBeCloseTo(otherBox.left, 0);
  // The table has no overflow of its own.
  const table = screen.container.querySelector('table') as HTMLElement;
  expect(table.scrollWidth).toBeLessThanOrEqual(table.clientWidth);
});

test('a review opens as a child row under the highlighted row, with no rule between them', async () => {
  const screen = await render(FitTable, {
    caption: 'Endpoints',
    columns: [
      { key: 'name', label: 'Name', rowHeader: true },
      { key: 'version', label: 'Version' },
    ],
    rows: [
      { id: 'one', name: 'payments', version: '3' },
      { id: 'two', name: 'refunds', version: '1' },
    ],
    reviewId: 'one',
    review: reviewSnippet,
  });
  const rows = [...screen.container.querySelectorAll('tbody tr')];
  expect(rows.map((row) => row.hasAttribute('data-reviewing'))).toEqual([
    true,
    false,
    false,
  ]);
  expect(rows[0]?.getAttribute('aria-current')).toBe('true');
  expect(rows[1]?.hasAttribute('data-review')).toBe(true);
  expect(rows[1]?.textContent).toContain('Review of payments');
  // The review row spans every column, and the row it belongs to has no line under it.
  expect(rows[1]?.querySelector('td')?.getAttribute('colspan')).toBe('2');
  expect(
    getComputedStyle(rows[0]?.querySelector('th, td') as HTMLElement)
      .borderBlockEndColor,
  ).toBe('rgba(0, 0, 0, 0)');
  expect(getComputedStyle(rows[0] as HTMLElement).backgroundColor).toBe(
    getComputedStyle(rows[1] as HTMLElement).backgroundColor,
  );
  expect(rows[2]?.hasAttribute('data-review')).toBe(false);
});

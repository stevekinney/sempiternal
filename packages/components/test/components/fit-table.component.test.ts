import { expect, test } from 'vitest';
import { render } from 'vitest-browser-svelte';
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
  expect(row.getBoundingClientRect().width).toBeCloseTo(
    other.getBoundingClientRect().width,
    0,
  );
});

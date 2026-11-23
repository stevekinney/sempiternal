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

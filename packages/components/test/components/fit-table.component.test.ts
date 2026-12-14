import { expect, test, vi } from 'vitest';
import { page } from 'vitest/browser';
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

test("the linked row is Cinder's current row: one continuous tint drawn past the row's start, with the text on the same edge as every other row", async () => {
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
  expect(row.hasAttribute('data-cinder-current')).toBe(true);
  expect(row.getAttribute('aria-current')).toBe('true');
  // Cinder draws a stacked row's tint on the row's `::after`, which reaches one gutter past the
  // row's start, so the row itself and its cells paint nothing.
  expect(getComputedStyle(row).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(getComputedStyle(row, '::after').backgroundColor).not.toBe(
    'rgba(0, 0, 0, 0)',
  );
  for (const cell of row.querySelectorAll('td, th')) {
    expect(getComputedStyle(cell).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  }
  const other = screen.container.querySelectorAll('tbody tr')[1] as HTMLElement;
  expect(getComputedStyle(other).backgroundColor).toBe('rgba(0, 0, 0, 0)');
  expect(getComputedStyle(other, '::after').backgroundColor).toBe(
    'rgba(0, 0, 0, 0)',
  );
  // The row is as wide as every other and its text starts where a plain row's does.
  const rowBox = row.getBoundingClientRect();
  const otherBox = other.getBoundingClientRect();
  expect(rowBox.width).toBeCloseTo(otherBox.width, 0);
  expect(rowBox.left).toBeCloseTo(otherBox.left, 0);
  const text = row.querySelector('th, td')?.getBoundingClientRect();
  const otherText = other.querySelector('th, td')?.getBoundingClientRect();
  expect(text?.left).toBeCloseTo(otherText?.left ?? NaN, 0);
  // The table has no overflow of its own.
  const table = screen.container.querySelector('table') as HTMLElement;
  expect(table.scrollWidth).toBeLessThanOrEqual(table.clientWidth);
});

test('the row under review is the only row marked, as the current row, and no row is added for the review', async () => {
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
  });
  const rows = [...screen.container.querySelectorAll('tbody tr')];
  expect(rows).toHaveLength(2);
  expect(rows.map((row) => row.hasAttribute('data-reviewing'))).toEqual([
    true,
    false,
  ]);
  expect(rows[0]?.hasAttribute('data-cinder-current')).toBe(true);
  expect(rows[1]?.hasAttribute('data-cinder-current')).toBe(false);
  expect(getComputedStyle(rows[0] as HTMLElement).backgroundColor).not.toBe(
    'rgba(0, 0, 0, 0)',
  );
  expect(getComputedStyle(rows[1] as HTMLElement).backgroundColor).toBe(
    'rgba(0, 0, 0, 0)',
  );
  expect(
    screen.container
      .querySelector('table')
      ?.hasAttribute('data-reviewing-table'),
  ).toBe(true);
});

test('while a review is open the optional columns are hidden, header and cells together, and the table stays a table', async () => {
  const screen = await render(FitTable, {
    caption: 'Namespaces',
    columns: [
      { key: 'name', label: 'Name', rowHeader: true },
      { key: 'keeps', label: 'Keeps runs', optional: 'narrow' },
      { key: 'archive', label: 'Archives to', optional: true },
      { key: 'action', label: 'Action' },
    ],
    rows: [{ id: 'one', name: 'orders', keeps: '30 days', archive: 'Off' }],
    reviewId: 'one',
  });
  // The hiding applies where the table is a table, at 900px and wider.
  await page.viewport(1000, 800);
  const hidden = (selector: string) =>
    [...screen.container.querySelectorAll(selector)].map(
      (cell) => getComputedStyle(cell).display === 'none',
    );
  // The always-optional column is hidden in the header and in its cells; the others are not.
  await expect
    .poll(() => hidden('thead th'))
    .toEqual([false, expect.any(Boolean), true, false]);
  expect(hidden('tbody th, tbody td')).toEqual([
    false,
    expect.any(Boolean),
    true,
    false,
  ]);
  expect(
    screen.container
      .querySelector('table')
      ?.hasAttribute('data-cinder-stacked'),
  ).toBe(false);
  await page.viewport(414, 896);
});

test('a table with no review keeps every column', async () => {
  const screen = await render(FitTable, {
    caption: 'Namespaces',
    columns: [
      { key: 'name', label: 'Name', rowHeader: true },
      { key: 'archive', label: 'Archives to', optional: true },
    ],
    rows: [{ id: 'one', name: 'orders', archive: 'Off' }],
  });
  for (const cell of screen.container.querySelectorAll('th, td'))
    expect(getComputedStyle(cell).display).not.toBe('none');
});

const longName =
  'billing-reconciliation-emea-production-long-namespace-name-0001';

test('while a review is open a long identifier wraps in a fill column and stays whole elsewhere', async () => {
  const screen = await render(FitTable, {
    caption: 'Namespaces',
    columns: [
      {
        key: 'name',
        label: 'Name',
        rowHeader: true,
        monospace: true,
        sizing: 'fill',
      },
      { key: 'queue', label: 'Queue', monospace: true },
    ],
    rows: [{ id: 'one', name: longName, queue: 'orders' }],
    reviewId: 'one',
  });
  // Wider than the 25rem (400px) a table under review stacks at, narrower than the name on one line.
  const wrapper = screen.container.querySelector('.fit') as HTMLElement;
  wrapper.style.inlineSize = '480px';
  const value = (cell: string) =>
    screen.container.querySelector(`tbody ${cell} .value`) as HTMLElement;
  await expect
    .poll(() => getComputedStyle(value('th')).whiteSpace)
    .toBe('normal');
  expect(getComputedStyle(value('td')).whiteSpace).toBe('nowrap');
  const table = screen.container.querySelector('table') as HTMLElement;
  const box = table.closest('.cinder-table-scroll') as HTMLElement;
  expect(table.hasAttribute('data-cinder-stacked')).toBe(false);
  await expect
    .poll(() => table.scrollWidth)
    .toBeLessThanOrEqual(box.clientWidth);
});

const frames = () =>
  new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  );

test('a linked row is scrolled to unless the page turns that off, and is marked either way', async () => {
  const scroll = vi
    .spyOn(Element.prototype, 'scrollIntoView')
    .mockImplementation(() => {});
  const properties = {
    caption: 'Endpoints',
    columns: [{ key: 'name', label: 'Name', rowHeader: true }],
    rows: [{ id: 'one', name: 'payments' }],
    linkedId: 'one',
  };
  const still = await render(FitTable, {
    ...properties,
    scrollToLinked: false,
  });
  await frames();
  expect(scroll).not.toHaveBeenCalled();
  expect(still.container.querySelector('tr[data-linked]')).not.toBeNull();
  await render(FitTable, properties);
  await expect.poll(() => scroll.mock.calls.length).toBeGreaterThan(0);
  scroll.mockRestore();
});

async function stackedTitle(
  options: { selfBanded?: boolean; bands?: boolean } = {},
) {
  const screen = await render(FitTable, {
    caption: 'Schedules',
    columns: [
      {
        key: 'name',
        label: 'Schedule',
        rowHeader: true,
        monospace: true,
        selfBanded: options.selfBanded ?? false,
      },
      { key: 'state', label: 'State' },
    ],
    rows: [{ id: 'one', name: 'nightly', state: 'Running' }],
    bands: options.bands ?? true,
  });
  const wrapper = screen.container.querySelector('.fit') as HTMLElement;
  wrapper.style.inlineSize = '343px';
  await expect
    .poll(() => screen.container.querySelector('th[data-cinder-stack-title]'))
    .not.toBeNull();
  return screen.container.querySelector(
    'tbody th[data-cinder-stack-title]',
  ) as HTMLElement;
}

test("a stacked card's title label stands in the title's band, a pixel down to meet its baseline", async () => {
  const label = getComputedStyle(await stackedTitle(), '::before');
  expect(label.lineHeight).toBe('28px');
  expect(label.paddingTop).toBe('1px');
});

test("without bands a stacked card's title label takes no pixel of its own", async () => {
  const title = await stackedTitle({ bands: false });
  expect(getComputedStyle(title, '::before').paddingTop).toBe('0px');
});

test('a stacked title takes room around it, except one that bands its own lines', async () => {
  const room = (title: HTMLElement) =>
    getComputedStyle(title.querySelector('.title-band') as Element).paddingTop;
  expect(parseFloat(room(await stackedTitle()))).toBeGreaterThan(0);
  expect(room(await stackedTitle({ selfBanded: true }))).toBe('0px');
});

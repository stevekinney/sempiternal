import { expect, test } from '@playwright/test';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import {
  entry,
  orders,
  searchPages,
} from '../../fixtures/executions/stub-data.ts';
import { open, rowCount, table } from './support.ts';

test('[executions] lists the workflow runs of the namespace with run, type, status and duration', async ({
  page,
}) => {
  await open(page, searchPages([orders(25)]));
  await expect(
    page.getByRole('heading', { level: 1, name: 'Executions' }),
  ).toBeVisible();
  // The count is said once, by the Workflows segment, and the headline says what the list is.
  await expect(
    page.getByText('Every workflow run in this namespace.'),
  ).toBeVisible();
  await expect(page.getByText(/\d+ (of \d+ )?match/)).toHaveCount(0);
  await expect(rowCount(page)).toHaveCount(25);
  const first = table(page)
    .getByRole('row')
    .filter({ hasText: 'order-1' })
    .first();
  await expect(
    first.getByRole('link', { name: 'order-1', exact: true }),
  ).toHaveAttribute(
    'href',
    /\/connections\/local\/namespaces\/orders\/workflows\/order-1\/runs\/00000000-0000-4000-8000-000000000001$/,
  );
  await expect(first).toContainText('…000001');
  await expect(first).toContainText('order');
  await assertNoOverlap(page);
});

test('[executions] each sentence about the view controls sits 4 to 8px under its own control, in the muted description style', async ({
  page,
}) => {
  await open(page, searchPages([orders(25)]));
  const switchLabel = page.locator('.cinder-toggle-field__label');
  await expect(switchLabel).toBeVisible();
  const measured = await page.evaluate(() => {
    const box = (element: Element) => element.getBoundingClientRect();
    const muted = (() => {
      const probe = document.createElement('span');
      probe.style.color = 'var(--cinder-text-muted)';
      document.body.appendChild(probe);
      const color = getComputedStyle(probe).color;
      probe.remove();
      return color;
    })();
    const select = document.querySelector('#view-select');
    const field = select?.closest('.cinder-select-field') ?? null;
    const control = field?.querySelector('[role="combobox"], button, select');
    const viewDescription = field?.querySelector(
      '.cinder-select-field__description',
    );
    const toggleField = document.querySelector('.cinder-toggle-field');
    const label = toggleField?.querySelector('.cinder-toggle-field__label');
    const switchDescription = toggleField?.querySelector(
      '.cinder-toggle-field__description',
    );
    if (!control || !viewDescription || !label || !switchDescription)
      return undefined;
    return {
      viewGap: box(viewDescription).top - box(control).bottom,
      switchGap: box(switchDescription).top - box(label).bottom,
      viewColor: getComputedStyle(viewDescription).color,
      switchColor: getComputedStyle(switchDescription).color,
      muted,
      viewText: viewDescription.textContent?.trim(),
      switchText: switchDescription.textContent?.trim(),
    };
  });
  expect(measured, 'both controls carry their own description').toBeDefined();
  if (!measured) return;
  expect(measured.viewGap).toBeGreaterThanOrEqual(4);
  expect(measured.viewGap).toBeLessThanOrEqual(8);
  expect(measured.switchGap).toBeGreaterThanOrEqual(4);
  expect(measured.switchGap).toBeLessThanOrEqual(8);
  expect(measured.viewColor).toBe(measured.muted);
  expect(measured.switchColor).toBe(measured.muted);
  // Each control says its own sentence, and no paragraph carries both.
  expect(measured.viewText).toMatch(/^Choose a view/);
  expect(measured.viewText).not.toMatch(/Details come from/);
  expect(measured.switchText).toMatch(/^Details come from/);
  expect(measured.switchText).not.toMatch(/Choose a view/);
});

test('[executions] Load more appends the next page and never repeats a run', async ({
  page,
}) => {
  const calls: unknown[] = [];
  await open(
    page,
    searchPages(
      [
        orders(25),
        [...orders(24, 26), entry({ workflowId: 'order-1', run: 1 })],
      ],
      calls as never,
    ),
  );
  await expect(rowCount(page)).toHaveCount(25);
  await page.getByRole('button', { name: 'Load more' }).dispatchEvent('click');
  // The second page repeats the first run, so 25 + 25 entries show 49 rows.
  await expect(rowCount(page)).toHaveCount(49);
  expect(calls).toHaveLength(2);
  await expect(page.getByRole('button', { name: 'Load more' })).toHaveCount(0);
});

test('[executions] Load more reads a second distinct page, so the row count goes from 25 to 50', async ({
  page,
}) => {
  await open(page, searchPages([orders(25), orders(25, 26)]));
  await expect(rowCount(page)).toHaveCount(25);
  await page.getByRole('button', { name: 'Load more' }).dispatchEvent('click');
  await expect(rowCount(page)).toHaveCount(50);
});

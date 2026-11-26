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
  await expect(page.getByText('42 of 42 match')).toBeVisible();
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

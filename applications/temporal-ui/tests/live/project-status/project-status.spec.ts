import { expect, test } from '@playwright/test';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

test('[project-status] takes a snapshot of the seeded namespace and reports each read with its own time', async ({
  page,
}) => {
  const { namespace } = readLiveState().fixture;
  const response = await visit(
    page,
    `/connections/live/namespaces/${encodeURIComponent(namespace)}/status`,
  );
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Project status' }),
  ).toBeVisible();
  await expect(page.getByText(/\d+ of \d+ reads answered/)).toBeVisible();
  await expect(page.getByText('Snapshot 1')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Take a new snapshot' }),
  ).toBeEnabled();
  await page.getByRole('button', { name: 'Take a new snapshot' }).click();
  await expect(page.getByText('Snapshot 2')).toBeVisible();
});

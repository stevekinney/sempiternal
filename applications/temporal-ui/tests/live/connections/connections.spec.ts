import { expect, test } from '@playwright/test';
import { visit } from '../../support/navigation.ts';

// The live profile names one connection, `live`, at the seeded server's address.
test('[connections] the seeded profile row shows a Healthy badge, its address and a namespace link', async ({
  page,
}) => {
  await visit(page, '/connections');
  const row = page
    .getByRole('table', { name: 'Servers' })
    .getByRole('row')
    .filter({ hasText: 'live' })
    .first();
  await expect(row).toContainText('Healthy');
  await expect(row).toContainText('127.0.0.1:17233');
  const link = row.getByRole('link', { name: 'default', exact: true });
  await expect(link).toHaveAttribute(
    'href',
    '/connections/live/namespaces/default',
  );
  // The version comes from the server, not from the page.
  await expect(row.locator('.cinder-badge').last()).not.toHaveText('Not known');
});

test('[connections] the doctor passes five checks it can run against the seeded server and reports the codec as skipped', async ({
  page,
}) => {
  await visit(page, '/connections');
  await page.getByText('live: every check passed').click();
  const report = page.getByRole('table', { name: 'Doctor checks for live' });
  await expect(
    report.getByRole('row').filter({ hasText: 'Connectivity' }),
  ).toContainText('Pass');
  await expect(
    report.getByRole('row').filter({ hasText: 'Codec' }),
  ).toContainText('Skipped');
});

test('[connections] the capability table answers for the seeded connection with a result for every proposed call', async ({
  page,
}) => {
  await visit(page, '/connections');
  const table = page.getByRole('table', {
    name: 'What this connection can do here',
  });
  await expect(table.getByRole('row')).toHaveCount(16);
  await expect(
    page.getByText('Checked 15 of at most 20 proposed calls'),
  ).toBeVisible();
});

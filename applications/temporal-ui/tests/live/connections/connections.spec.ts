import { expect, test } from '@playwright/test';
import { liveTemporalAddress } from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

// The live profile names one connection, `live`, at the seeded server's address.
test('[connections] the seeded profile row shows a Healthy badge, its address and a namespace count that links', async ({
  page,
}) => {
  await visit(page, '/connections');
  const row = page
    .getByRole('table', { name: 'Servers' })
    .getByRole('row')
    .filter({ hasText: 'live' })
    .first();
  await expect(row).toContainText('Healthy');
  await expect(row).toContainText(liveTemporalAddress());
  // The namespaces are a count that links to the connection's Namespaces page.
  const link = row.getByRole('link', { name: /^\d+ namespaces?$/ });
  await expect(link).toHaveAttribute('href', '/connections/live/namespaces');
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

test('[connections] the capability section answers for the seeded connection with a result for every proposed call', async ({
  page,
}) => {
  await visit(page, '/connections');
  await expect(
    page.getByText(/^15 of at most 20 proposed calls checked at/),
  ).toBeVisible();
  // Every call is counted under one disclosure per answer, so the counts add up to the fifteen
  // that were proposed.
  const disclosures = page.getByRole('button', {
    name: /^\d+ actions?( is| are|:)/,
  });
  const counts = (await disclosures.allTextContents()).map((text) =>
    Number(/^\d+/.exec(text.trimStart())?.[0]),
  );
  expect(counts.reduce((sum, count) => sum + count, 0)).toBe(15);
});

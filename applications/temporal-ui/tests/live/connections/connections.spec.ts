import { expect, test } from '@playwright/test';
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
  await expect(row).toContainText('127.0.0.1:17233');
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
  // Every call is either a row of the exceptions table or counted under the disclosure of the
  // plainly available ones, so the two add up to the fifteen that were proposed.
  const exceptions = page.getByRole('table', {
    name: 'Actions that are not plainly available',
  });
  const disclosure = page.getByRole('button', {
    name: /^\d+ actions? (is|are) available$/,
  });
  const held =
    (await exceptions.count()) === 0
      ? 0
      : (await exceptions.getByRole('row').count()) - 1;
  const available =
    (await disclosure.count()) === 0
      ? 0
      : Number(/^\d+/.exec(await disclosure.innerText())?.[0]);
  expect(held + available).toBe(15);
});

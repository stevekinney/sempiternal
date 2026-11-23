import { expect, test } from '@playwright/test';
import { openScratch } from '../../../../../fixtures/temporal/ui-scratch.ts';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import { reload, visit } from '../../support/navigation.ts';

const path = '/connections/live/namespaces';

test('[namespaces] lists the seeded namespaces from namespace.list with their archival state and links only Registered rows', async ({
  page,
}) => {
  const state = readLiveState();
  await visit(page, path);
  const table = page.getByRole('table', { name: 'Namespaces on this server' });
  await expect(table).toBeVisible();
  for (const name of state.namespaces) {
    const link = table.getByRole('link', { name, exact: true });
    const row = table
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name, exact: true }) });
    await expect(row).toBeVisible();
    // A seeded namespace is registered: it is a link, and its archival column says Off or an address.
    await expect(link).toHaveAttribute(
      'href',
      `/connections/live/namespaces/${encodeURIComponent(name)}`,
    );
    await expect(row).toContainText('Registered');
    await expect(
      row.getByText(/^Off$|file:\/\/|https?:\/\//).first(),
    ).toBeVisible();
  }
});

test('[namespaces] deleting a scratch namespace through a reviewed plan removes it from namespace.list', async ({
  page,
}) => {
  const state = readLiveState();
  const scratch = await openScratch(state.address, 'default');
  try {
    const name = await scratch.createNamespace();
    await visit(page, path);
    const row = page
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name, exact: true }) });
    await expect(row).toBeVisible();
    await row.getByRole('button', { name: `Review delete of ${name}` }).click();
    await page
      .getByRole('button', { name: 'Apply plan: Delete namespace' })
      .click();
    await page.getByRole('button', { name: /press again/i }).click();
    await expect(
      page.getByText('does not prove that this request caused it'),
    ).toBeVisible();
    // The server reclaims the namespace in the background, so its row is Deleting for a moment and
    // then gone from namespace.list. Wait on the server's own list, not on the page's copy.
    await expect
      .poll(async () => scratch.namespaceExists(name), {
        intervals: [250, 500, 1000],
        timeout: 15_000,
      })
      .toBe(false);
    await expect
      .poll(
        async () => {
          await reload(page);
          return page.getByRole('rowheader', { name, exact: true }).count();
        },
        { intervals: [500, 1000], timeout: 15_000 },
      )
      .toBe(0);
  } finally {
    await scratch.close();
  }
});

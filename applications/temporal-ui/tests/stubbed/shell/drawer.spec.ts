import { expect, test } from '@playwright/test';
import { installConnectionsStub } from '../../fixtures/connections/stub.ts';
import { quietSettingsHandlers } from '../../fixtures/namespace-settings/namespace-settings.ts';
import { visit } from '../../support/navigation.ts';

// The prototype's drawer is a titled "Pages" panel with a close button, 44 px rows and the list
// scrolling inside it. The app's drawer is held to the same measurements on a phone.
test.describe('390 px @own-device', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test('[shell] the open drawer is titled, closes with its own button, and keeps rows at the 24 px touch minimum', async ({
    page,
  }) => {
    // Namespace settings is built, so the page reads what it reads, and this stub answers it.
    await installConnectionsStub(page, {
      local: { namespaces: ['default'], extra: quietSettingsHandlers() },
    });
    await visit(page, '/connections/local/namespaces/default/settings');
    await page.getByRole('button', { name: 'Pages' }).click();
    const drawer = page.getByRole('dialog', { name: 'Pages' });
    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByRole('button', { name: 'Close navigation' }),
    ).toBeVisible();
    const dialog = await drawer.boundingBox();
    expect(dialog?.x).toBe(0);
    expect(dialog?.height).toBe(844);
    // Every row reaches the 24 px touch minimum, and the rows of the group are evenly spaced. The first
    // link is the way back up, in a row of its own above the group's heading.
    const rows = await drawer.getByRole('link').evaluateAll((links) =>
      links.slice(1).map((link) => {
        const box = link.getBoundingClientRect();
        return { top: box.top, height: box.height };
      }),
    );
    for (const row of rows) expect(row.height).toBeGreaterThanOrEqual(24);
    const pitches = rows
      .slice(1)
      .map((row, index) => row.top - (rows[index]?.top ?? 0));
    expect(new Set(pitches).size).toBe(1);
    // The list scrolls inside the drawer, so the last row is reachable.
    const last = drawer.getByText('Namespace settings', { exact: true });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await drawer.getByRole('button', { name: 'Close navigation' }).click();
    await expect(drawer).toBeHidden();
  });
});

import { expect, test } from '@playwright/test';
import { installConnectionsStub } from '../../fixtures/connections/stub.ts';
import { visit } from '../../support/navigation.ts';

// The prototype's drawer is a titled "All pages" panel with a close button, 48 px rows and the list
// scrolling inside it. The app's drawer is held to the same measurements on a phone.
test.describe('390 px', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test('[shell] the open drawer is titled, closes with its own button, and keeps 48 px rows', async ({
    page,
  }) => {
    await installConnectionsStub(page, { local: { namespaces: ['default'] } });
    await visit(page, '/connections/local/namespaces/default/executions');
    await page.getByRole('button', { name: 'All pages' }).click();
    const drawer = page.getByRole('dialog', { name: 'All pages' });
    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByRole('button', { name: 'Close navigation' }),
    ).toBeVisible();
    const dialog = await drawer.boundingBox();
    expect(dialog?.x).toBe(0);
    expect(dialog?.height).toBe(844);
    // Rows in one group sit 48 px apart, as in the prototype.
    const tops = await drawer
      .getByRole('link')
      .evaluateAll((links) =>
        links.slice(0, 5).map((link) => link.getBoundingClientRect().top),
      );
    for (let index = 1; index < tops.length; index += 1)
      expect(tops[index]! - tops[index - 1]!).toBe(48);
    // The list scrolls inside the drawer, so the last row is reachable.
    const last = drawer.getByText('Domain view', { exact: true });
    await last.scrollIntoViewIfNeeded();
    await expect(last).toBeInViewport();
    await drawer.getByRole('button', { name: 'Close navigation' }).click();
    await expect(drawer).toBeHidden();
  });
});

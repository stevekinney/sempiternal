import { expect, test, type Page } from '@playwright/test';
import { installConnectionsStub } from '../../fixtures/connections/stub.ts';
import { visit } from '../../support/navigation.ts';

test.beforeEach(async ({ page }) => {
  await installConnectionsStub(page, {
    local: { namespaces: ['default', 'orders'] },
    staging: { namespaces: ['default'] },
  });
});

const box = async (locator: ReturnType<Page['locator']>) => {
  const found = await locator.boundingBox();
  if (found === null) throw new Error('the element has no box');
  return found;
};

test('[shell] before a connection is chosen the header shows no scope, since the page itself is the connection chooser', async ({
  page,
}) => {
  await visit(page, '/connections');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Connections' }),
  ).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Scope' })).toHaveCount(0);
});

test('[shell] a connection with no namespace reads "Choose a namespace" with a caret, and says its kind only in its accessible name', async ({
  page,
}) => {
  await visit(page, '/connections/local/namespaces');
  const scope = page.getByRole('navigation', { name: 'Scope' });
  await expect(scope.getByRole('button')).toHaveCount(1);
  const namespace = scope.getByRole('button', {
    name: 'Namespace: none chosen',
  });
  await expect(namespace).toHaveText('Choose a namespace');
  await expect(namespace).toBeEnabled();
  await expect(namespace.locator('svg')).toHaveCount(1);
  // The placeholder has room beside the mark, so it is never cut short.
  const label = namespace.locator('.label');
  expect(
    await label.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
});

// The placeholder is longer than the namespace names it replaces, so on a phone it must give way
// rather than run under the menu button or off the screen.
test('[shell] the scope control stays inside the header, clear of the menu button', async ({
  page,
}) => {
  await visit(page, '/connections/local/namespaces');
  const namespace = await box(
    page.getByRole('button', { name: /^Namespace:/ }),
  );
  const viewport = page.viewportSize();
  if (viewport === null) throw new Error('no viewport');
  const menu = page.getByRole('button', { name: 'Pages' });
  const limit =
    (await menu.count()) === 0 ? viewport.width : (await box(menu)).x;
  expect(namespace.x + namespace.width).toBeLessThanOrEqual(limit);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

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

test('[shell] nothing chosen reads "Choose a connection" with a caret and no namespace segment', async ({
  page,
}) => {
  await visit(page, '/connections');
  const scope = page.getByRole('navigation', { name: 'Scope' });
  await expect(scope.getByRole('button')).toHaveCount(1);
  const connection = scope.getByRole('button', { name: /^Connection:/ });
  await expect(connection).toHaveText('Choose a connection');
  await expect(connection.locator('svg')).toHaveCount(1);
  // Alone in the header the placeholder has room, so it is never cut short.
  const label = connection.locator('.label');
  expect(
    await label.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
});

test('[shell] a connection with no namespace reads "Choose a namespace" and both segments carry a caret', async ({
  page,
}) => {
  await visit(page, '/connections/local/namespaces');
  const scope = page.getByRole('navigation', { name: 'Scope' });
  const connection = scope.getByRole('button', { name: 'Connection: local' });
  const namespace = scope.getByRole('button', { name: /^Namespace:/ });
  await expect(namespace).toHaveText('Choose a namespace');
  await expect(namespace).toBeEnabled();
  await expect(connection.locator('svg')).toHaveCount(1);
  await expect(namespace.locator('svg')).toHaveCount(1);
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
  const menu = page.getByRole('button', { name: 'All pages' });
  const limit =
    (await menu.count()) === 0 ? viewport.width : (await box(menu)).x;
  expect(namespace.x + namespace.width).toBeLessThanOrEqual(limit);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
});

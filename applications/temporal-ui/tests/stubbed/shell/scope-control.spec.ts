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

test('[shell] nothing chosen reads "Choose one" under "Connection" with a caret and no namespace segment', async ({
  page,
}) => {
  await visit(page, '/connections');
  const scope = page.getByRole('navigation', { name: 'Scope' });
  await expect(scope.getByRole('button')).toHaveCount(1);
  const connection = scope.getByRole('button', { name: /^Connection:/ });
  // Each segment names its kind on its face, small and above the name.
  await expect(connection.locator('.kind')).toHaveText('Connection');
  await expect(connection.locator('.label')).toHaveText('Choose one');
  await expect(connection.locator('svg')).toHaveCount(1);
  // Alone in the header the placeholder has room, so it is never cut short.
  const label = connection.locator('.label');
  expect(
    await label.evaluate((node) => node.scrollWidth <= node.clientWidth),
  ).toBe(true);
});

test('[shell] a connection with no namespace reads "Choose one" under "Namespace" and both segments carry a caret', async ({
  page,
}) => {
  await visit(page, '/connections/local/namespaces');
  const scope = page.getByRole('navigation', { name: 'Scope' });
  const connection = scope.getByRole('button', { name: 'Connection: local' });
  const namespace = scope.getByRole('button', { name: /^Namespace:/ });
  await expect(connection.locator('.kind')).toHaveText('Connection');
  await expect(namespace.locator('.kind')).toHaveText('Namespace');
  await expect(namespace.locator('.label')).toHaveText('Choose one');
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

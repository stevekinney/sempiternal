import { expect, test } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import {
  capabilityHandler,
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { visit, reload } from '../../support/navigation.ts';

type Route = { id: string; pattern: string; listPattern?: string };
const manifest = JSON.parse(
  readFileSync(
    new URL(
      '../../../../../packages/components/route-manifest.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as { routes: Route[] };
const groups = [
  'Connection',
  'Namespace',
  'Executions',
  'Workflow run',
  'Platform',
  'Namespace administration',
];
const base = '/connections/local/namespaces/default';

test.beforeEach(async ({ page }) => {
  await installGatewayStub(page, {
    ...namespaceListHandler(['default', 'orders']),
    'connection.capabilities': capabilityHandler('review-plan-required'),
  });
});

test.describe('1280 px', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test('[shell] a SideNavigation lists the six groups', async ({ page }) => {
    await visit(page, `${base}/executions`);
    const navigation = page.getByRole('navigation', { name: 'Pages' });
    for (const group of groups)
      await expect(
        navigation.getByText(group, { exact: true }).first(),
      ).toBeVisible();
    await expect(page.getByRole('button', { name: 'All pages' })).toHaveCount(
      0,
    );
  });
});

test.describe('390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  test('[shell] the navigation folds into a Collapsible labelled All pages', async ({
    page,
  }) => {
    await visit(page, `${base}/executions`);
    const trigger = page.getByRole('button', { name: 'All pages' });
    await expect(trigger).toBeVisible();
    await trigger.click();
    for (const group of groups)
      await expect(
        page
          .getByRole('navigation', { name: 'Pages' })
          .getByText(group, { exact: true })
          .first(),
      ).toBeVisible();
  });
});

test('[shell] the connection switcher lists the profiles, and a choice changes the URL and survives a reload', async ({
  page,
}) => {
  await visit(page, `${base}/executions`);
  const connection = page.getByRole('combobox', { name: 'Connection' });
  await expect(connection.locator('option')).toHaveText(['local', 'staging']);
  await connection.selectOption('staging');
  await expect(page).toHaveURL(/\/connections\/staging\/namespaces$/);
  await reload(page);
  await expect(page).toHaveURL(/\/connections\/staging\/namespaces$/);
  await expect(page.getByRole('combobox', { name: 'Connection' })).toHaveValue(
    'staging',
  );
});

test('[shell] the namespace switcher lists namespace.list, keeps a route without namespace parameters, and survives a reload', async ({
  page,
}) => {
  await visit(page, `${base}/executions`);
  const namespace = page.getByRole('combobox', { name: 'Namespace' });
  await expect(namespace.locator('option')).toHaveText(['default', 'orders']);
  await namespace.selectOption('orders');
  await expect(page).toHaveURL(
    '/connections/local/namespaces/orders/executions',
  );
  await reload(page);
  await expect(page).toHaveURL(
    '/connections/local/namespaces/orders/executions',
  );
  await expect(page.getByRole('combobox', { name: 'Namespace' })).toHaveValue(
    'orders',
  );
});

test('[shell] a namespace choice on a route with a namespace parameter lands on that namespace attention route', async ({
  page,
}) => {
  await visit(page, `${base}/schedules/nightly`);
  await page
    .getByRole('combobox', { name: 'Namespace' })
    .selectOption('orders');
  await expect(page).toHaveURL('/connections/local/namespaces/orders');
  await expect(page.locator('[data-route-id]')).toHaveAttribute(
    'data-route-id',
    'attention',
  );
});

// A route is built once its page exists: a kit page folder, or for the root redirect the app's own
// root route. A built route is served by that page, so only the rest still reach the catch-all.
const packagePages = new URL(
  '../../../../../packages/components/src/pages/',
  import.meta.url,
);
const applicationRoutes = new URL('../../../src/routes/', import.meta.url);
function isBuilt(id: string): boolean {
  return id === 'root'
    ? existsSync(new URL('+page.server.ts', applicationRoutes))
    : existsSync(new URL(`${id}/index.ts`, packagePages));
}

test('[shell] the catch-all serves every unbuilt registry pattern and both pattern forms as unbuilt, and 404s an unknown path', async ({
  page,
}) => {
  const forms = manifest.routes.flatMap((route) =>
    route.pattern === ''
      ? []
      : [
          { id: route.id, pattern: route.pattern },
          ...(route.listPattern === undefined
            ? []
            : [{ id: route.id, pattern: route.listPattern }]),
        ],
  );
  expect(forms).toHaveLength(30);
  for (const { id, pattern } of forms.filter((form) => !isBuilt(form.id))) {
    const path = pattern.replace(
      /:([A-Za-z]+)/g,
      (_, name: string) => `sample-${name}`,
    );
    const response = await visit(page, path);
    expect(response?.status(), path).toBe(200);
    const marker = page.locator('[data-route-status="unbuilt"]');
    await expect(marker, path).toHaveAttribute('data-route-id', id);
  }
  expect(
    (
      await visit(page, '/connections/local/namespaces/default/unknown')
    )?.status(),
  ).toBe(404);
});

test('[shell] an identifier with a slash, a percent sign, a space and non-ASCII characters round-trips through the router', async ({
  page,
}) => {
  const identifier = 'order/42 100%é中';
  await visit(page, `${base}/workflows/${encodeURIComponent(identifier)}`);
  const marker = page.locator('[data-route-status="unbuilt"]');
  await expect(marker).toHaveAttribute('data-route-id', 'workflow-chain');
  const parameters = JSON.parse(
    (await marker.getAttribute('data-route-parameters')) ?? '{}',
  ) as { workflowId: string };
  expect(parameters.workflowId).toBe(identifier);
});

import { expect, test, type Page } from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import {
  capabilityHandler,
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { visit, reload } from '../../support/navigation.ts';
import { attentionStub, calmState } from '../../fixtures/attention/stubs.ts';
import { quietSettingsHandlers } from '../../fixtures/namespace-settings/namespace-settings.ts';
import {
  baseHandlers,
  orders,
  path as executionsPath,
  searchPages,
} from '../../fixtures/executions/stub-data.ts';

type Route = {
  id: string;
  label: string;
  pattern: string;
  listPattern?: string;
  kitPage: boolean;
};
const manifest = JSON.parse(
  readFileSync(
    new URL(
      '../../../../../packages/components/route-manifest.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as { routes: Route[] };
const namespacePages = [
  'Attention',
  'Project status',
  'Executions',
  'Schedules',
  'Task queues',
  'Workers',
  'Deployments',
  'Batches',
  'Namespace settings',
];
const base = '/connections/local/namespaces/default';

test.beforeEach(async ({ page }) => {
  await installGatewayStub(page, {
    // Namespace settings is built, so the page reads what it reads: a namespace with nothing custom.
    ...quietSettingsHandlers(),
    // Attention is built, so choosing it reads what that page reads.
    ...attentionStub(calmState()),
    ...namespaceListHandler(['default', 'orders']),
    'connection.capabilities': capabilityHandler('review-plan-required'),
    // Schedules is built, so a schedule that is visited is read, and this stub has none.
    'schedule.describe': () => ({
      error: {
        code: 'NOT_FOUND',
        message: 'No such schedule.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
});

test('[shell] the footer links directly to the open-source guides and release notes', async ({
  page,
}) => {
  await visit(page, `${base}/settings`);
  const footer = page.getByRole('contentinfo');
  const links = footer.getByRole('link');
  await expect(links).toHaveText([
    'Quickstart',
    'Operator reference',
    'Release notes',
  ]);
  const documentation =
    'https://github.com/stevekinney/sempiternal/blob/main/documentation';
  for (const [index, file] of [
    'native-quickstart.md',
    'operator-reference.md',
    'release-notes.md',
  ].entries()) {
    await expect(links.nth(index)).toHaveAttribute(
      'href',
      `${documentation}/${file}`,
    );
  }

  for (const retiredPage of [
    '/product',
    '/product/pricing',
    '/product/get-started',
    '/product/documentation',
    '/product/changelog',
  ]) {
    expect((await visit(page, retiredPage))?.status(), retiredPage).toBe(404);
  }
});

test.describe('1280 px', () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test('[shell] the SideNavigation lists only the pages of the namespace the person is in', async ({
    page,
  }) => {
    await visit(page, `${base}/settings`);
    const navigation = page.getByRole('navigation', { name: 'Pages' });
    await expect(navigation.getByRole('link')).toHaveText([
      'Namespaces in connection local',
      ...namespacePages,
    ]);
    await expect(
      navigation.getByRole('link', { name: 'Namespace settings' }),
    ).toHaveAttribute('aria-current', 'page');
    // The menu offers nothing it cannot open: no disabled rows, and no page of another level.
    await expect(
      navigation.locator('[disabled], [aria-disabled="true"]'),
    ).toHaveCount(0);
    await expect(navigation.getByText('Command journal')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Pages' })).toHaveCount(0);
    await expect(page.getByRole('dialog')).toHaveCount(0);
  });
});

test.describe('390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } });
  const drawer = (page: Page) => page.getByRole('dialog', { name: 'Pages' });

  test('[shell] the navigation is an overlay drawer that lists the namespace pages, closes on choosing a page and on Escape', async ({
    page,
  }) => {
    await visit(page, `${base}/settings`);
    // No inline navigation pushes the content down: the pages live behind the menu button.
    await expect(page.getByRole('navigation', { name: 'Pages' })).toHaveCount(
      0,
    );
    const menu = page.getByRole('button', { name: 'Pages' });
    await menu.click();
    await expect(drawer(page)).toBeVisible();
    const navigation = drawer(page).getByRole('navigation', { name: 'Pages' });
    for (const label of namespacePages)
      await expect(
        navigation.getByRole('link', { name: label, exact: true }),
        label,
      ).toBeVisible();

    await navigation.getByRole('link', { name: 'Attention' }).click();
    await expect(page).toHaveURL(`${base}`);
    await expect(drawer(page)).toBeHidden();

    await menu.click();
    await expect(drawer(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer(page)).toBeHidden();
    await expect(menu).toBeFocused();
  });

  test('[shell] a control the page scrolls to stops below the pinned header, not under it', async ({
    page,
  }) => {
    await installGatewayStub(page, baseHandlers(searchPages([orders(25)])));
    await visit(page, executionsPath);
    const links = page
      .getByRole('table', { name: 'Workflow executions' })
      .getByRole('link', { name: /^order-/ });
    await expect(links.first()).toBeVisible();
    const header = page.locator('header.top');
    // The room is read from the header once the shell is on the page.
    await expect
      .poll(() =>
        page.evaluate(() =>
          document.documentElement.style.getPropertyValue(
            '--shell-header-height',
          ),
        ),
      )
      .toMatch(/^[\d.]+px$/);
    for (const index of [10, 20]) {
      await links.nth(index).evaluate((element) => {
        element.scrollIntoView({ block: 'start', behavior: 'instant' });
      });
      const headerBottom = (await header.boundingBox())?.y ?? 0;
      const top = (await links.nth(index).boundingBox())?.y ?? 0;
      const headerHeight = (await header.boundingBox())?.height ?? 0;
      expect(
        top,
        `link ${index} stops under the header (header ends at ${headerBottom + headerHeight})`,
      ).toBeGreaterThanOrEqual(headerBottom + headerHeight);
    }
  });
});

// The scope is one trigger named for the namespace. Its menu holds the namespaces, then the
// connections when there is more than one.
async function choose(
  page: Page,
  group: 'Connection' | 'Namespace',
  name: string,
) {
  await page.getByRole('button', { name: /^Namespace:/ }).click();
  await page
    .getByRole('group', { name: group })
    .getByRole('menuitemradio', { name })
    .click();
}

test('[shell] the connection is the second group of the namespace menu, and a choice changes the URL and survives a reload', async ({
  page,
}) => {
  await visit(page, `${base}/settings`);
  // The header names only the namespace, as the monospace identifier; its kind is in the
  // trigger's accessible name, and the connection has no trigger of its own.
  const trigger = page.getByRole('button', { name: 'Namespace: default' });
  await expect(trigger).toHaveText('default');
  await expect(page.locator('header.top .label')).toHaveCSS(
    'font-family',
    /mono/i,
  );
  await expect(
    page.locator('header.top').getByRole('button', { name: /^Connection/ }),
  ).toHaveCount(0);
  await trigger.click();
  const connections = page
    .getByRole('group', { name: 'Connection' })
    .getByRole('menuitemradio');
  await expect(connections).toHaveText(['local', 'staging']);
  await expect(
    page.getByRole('menuitemradio', { name: 'local' }),
  ).toHaveAttribute('aria-checked', 'true');
  await page.getByRole('menuitemradio', { name: 'staging' }).click();
  await expect(page).toHaveURL(/\/connections\/staging\/namespaces$/);
  await reload(page);
  await expect(page).toHaveURL(/\/connections\/staging\/namespaces$/);
  await page.getByRole('button', { name: 'Namespace: none chosen' }).click();
  await expect(
    page.getByRole('menuitemradio', { name: 'staging' }),
  ).toHaveAttribute('aria-checked', 'true');
});

test('[shell] the namespace menu lists namespace.list, keeps a route without namespace parameters, and survives a reload', async ({
  page,
}) => {
  await visit(page, `${base}/settings`);
  await page.getByRole('button', { name: /^Namespace:/ }).click();
  await expect(
    page.getByRole('group', { name: 'Namespace' }).getByRole('menuitemradio'),
  ).toHaveText(['default', 'orders']);
  await page.getByRole('menuitemradio', { name: 'orders' }).click();
  await expect(page).toHaveURL('/connections/local/namespaces/orders/settings');
  await reload(page);
  await expect(page).toHaveURL('/connections/local/namespaces/orders/settings');
  await expect(
    page.getByRole('button', { name: 'Namespace: orders' }),
  ).toBeVisible();
});

test('[shell] a namespace choice on a route with a namespace parameter lands on that namespace attention route', async ({
  page,
}) => {
  await visit(page, `${base}/schedules/nightly`);
  await choose(page, 'Namespace', 'orders');
  await expect(page).toHaveURL('/connections/local/namespaces/orders');
  // The calm Attention page, which the stub answers, offers the way on to every execution.
  await expect(
    page.getByRole('link', { name: 'See every execution' }),
  ).toBeVisible();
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
  expect(forms).toHaveLength(31);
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
  const asked: string[] = [];
  await installGatewayStub(page, {
    ...namespaceListHandler(['default']),
    ...capabilityHandler('direct'),
    'schedule.describe': (input) => {
      asked.push((input as { scheduleId: string }).scheduleId);
      return {
        error: {
          code: 'NOT_FOUND',
          message: 'No such schedule.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      };
    },
  });
  await visit(page, `${base}/schedules/${encodeURIComponent(identifier)}`);
  // The built Schedules page reads the schedule by the exact identifier the router decoded.
  await expect(page.getByText('No schedule by this name')).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 1, name: /order\/42 100%é中/ }),
  ).toBeVisible();
  expect(asked).toEqual([identifier]);
});

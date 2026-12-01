import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  readLiveState,
  root,
} from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

// The full link audit (M5-C). Starting from every list page of the seeded namespace, the crawl
// follows links until it holds one real address for every shipped route: its route fixture. Every
// in-app link on every fixture is then opened, and each must answer 200 with a heading, no
// placeholder for an unbuilt page, and no console error.

type ManifestRoute = {
  id: string;
  shipped: boolean;
  pattern: string;
  listPattern?: string;
};

const routes = (
  JSON.parse(
    readFileSync(join(root, 'packages/components/route-manifest.json'), 'utf8'),
  ) as { routes: ManifestRoute[] }
).routes.filter(
  (route) => route.shipped && route.id !== 'root' && route.id !== 'design',
);

const matcher = (pattern: string) =>
  new RegExp(`^${pattern.replace(/:[A-Za-z]+/g, '[^/]+')}$`);
/** Every page a fixture is needed for: each route, and separately the list of a route that has one. */
const fixtureKeys = routes.flatMap((route) =>
  route.listPattern === undefined ? [route.id] : [`${route.id} list`, route.id],
);
/** The fixture key an address belongs to. */
function routeOf(path: string): string | undefined {
  for (const route of routes) {
    if (matcher(route.pattern).test(path)) return route.id;
    if (
      route.listPattern !== undefined &&
      matcher(route.listPattern).test(path)
    )
      return `${route.id} list`;
  }
  return undefined;
}

const connection = 'live';
const fixtures = new Map<string, string>();
const linksOf = new Map<string, Set<string>>();
const checked = new Set<string>();

async function inAppLinks(page: Page): Promise<string[]> {
  const hrefs = await page
    .locator('a[href]')
    .evaluateAll((anchors) =>
      anchors.map((anchor) => (anchor as HTMLAnchorElement).href),
    );
  const origin = new URL(page.url()).origin;
  return [
    ...new Set(
      hrefs
        .map((href) => new URL(href))
        .filter(
          (url) => url.origin === origin && !url.pathname.startsWith('/_app/'),
        )
        .map((url) => url.pathname + url.search),
    ),
  ];
}

test.describe.configure({ mode: 'serial' });

test.beforeAll(async ({ browser }) => {
  test.setTimeout(10 * 60_000);
  const { fixture } = readLiveState();
  const namespacePath = `/connections/${connection}/namespaces/${fixture.namespace}`;
  const queue = [
    '/connections',
    `/connections/${connection}/namespaces`,
    `/connections/${connection}/nexus-endpoints`,
    `/connections/${connection}/clusters`,
    `/connections/${connection}/command-journal`,
    namespacePath,
    ...[
      'status',
      'executions',
      'schedules',
      'task-queues',
      'workers',
      'deployments',
      'batches',
      'settings',
    ].map((page) => `${namespacePath}/${page}`),
  ];
  const visited = new Set<string>();
  const page = await browser.newPage();
  try {
    while (queue.length > 0 && fixtures.size < fixtureKeys.length) {
      const address = queue.shift()!;
      if (visited.has(address)) continue;
      visited.add(address);
      const route = routeOf(new URL(address, 'http://x').pathname);
      if (route === undefined) continue;
      const response = await visit(page, address);
      if (!response?.ok()) continue;
      if (!fixtures.has(route)) fixtures.set(route, address);
      const links = await inAppLinks(page);
      linksOf.set(address, new Set(links));
      for (const link of links) {
        const target = routeOf(new URL(link, 'http://x').pathname);
        if (target !== undefined && !fixtures.has(target)) queue.push(link);
      }
    }
  } finally {
    await page.close();
  }
});

test('[link audit] the crawl finds a fixture for every shipped route', () => {
  const missing = fixtureKeys.filter((key) => !fixtures.has(key));
  expect(missing, 'routes the seeded namespace never linked to').toEqual([]);
});

for (const key of fixtureKeys) {
  test(`[link audit] every in-app link on the ${key} fixture opens a built page with no console error`, async ({
    page,
  }) => {
    const fixture = fixtures.get(key);
    expect(fixture, `${key} has a fixture`).toBeDefined();
    const links = [...(linksOf.get(fixture!) ?? [])].filter(
      (link) => !checked.has(link),
    );
    // Each link is one page load; the default 30 seconds covers a page, not a list of them.
    test.setTimeout(30_000 + links.length * 10_000);
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('pageerror', (error) => errors.push(error.message));
    for (const link of links) {
      checked.add(link);
      errors.length = 0;
      const response = await visit(page, link);
      expect(response?.status(), `${link} answers 200`).toBe(200);
      await expect(
        page.getByRole('heading', { level: 1 }).first(),
        `${link} has a heading`,
      ).not.toBeEmpty();
      await expect(
        page.locator('[data-route-status="unbuilt"]'),
        `${link} is not a placeholder`,
      ).toHaveCount(0);
      await expect(page.getByText('This page is not built yet')).toHaveCount(0);
      expect(errors, `${link} logs no console error`).toEqual([]);
    }
  });
}

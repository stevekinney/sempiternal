import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, type ConsoleMessage, type Page } from '@playwright/test';
import { root } from '../../../../tooling/temporal-ui-live-state.ts';
import { visitLoaded } from './navigation.ts';

// What the live and the stubbed link audits share: the shipped routes, the key each address
// belongs to, how a page's in-app links are read, and what a linked page must be.

type ManifestRoute = {
  id: string;
  shipped: boolean;
  pattern: string;
  listPattern?: string;
};

/** Every shipped route but the root, which has no content of its own, and the design page. */
export const routes = (
  JSON.parse(
    readFileSync(join(root, 'packages/components/route-manifest.json'), 'utf8'),
  ) as { routes: ManifestRoute[] }
).routes.filter(
  (route) => route.shipped && route.id !== 'root' && route.id !== 'design',
);

const matcher = (pattern: string) =>
  new RegExp(`^${pattern.replace(/:[A-Za-z]+/g, '[^/]+')}$`);

/** Every page an address is needed for: each route, and separately the list of a route that has one. */
export const fixtureKeys = routes.flatMap((route) =>
  route.listPattern === undefined ? [route.id] : [`${route.id} list`, route.id],
);

/** The fixture key an address belongs to. */
export function routeOf(path: string): string | undefined {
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

/** The in-app links on the page now open: same origin, and not the application's own assets. */
export async function inAppLinks(page: Page): Promise<string[]> {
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

/**
 * Collects the console errors and page errors a page logs from now on. `ignore` names a console
 * message that is expected, so a caller says exactly which one rather than muting errors.
 */
export function collectErrors(
  page: Page,
  ignore: (message: ConsoleMessage) => boolean = () => false,
): string[] {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' && !ignore(message))
      errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(error.message));
  return errors;
}

/**
 * Opens one address and asserts that it answers 200 with a heading, is not a placeholder for an
 * unbuilt page, and logs no console error. The page is read once it has loaded its data.
 */
export async function expectBuiltPage(
  page: Page,
  link: string,
  errors: string[],
): Promise<void> {
  errors.length = 0;
  const response = await visitLoaded(page, link);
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

import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

const manifest = JSON.parse(
  readFileSync(
    new URL(
      '../../../../../packages/components/route-manifest.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as { routes: { id: string; pattern: string; listPattern?: string }[] };
const pages = new URL(
  '../../../../../packages/components/src/pages/',
  import.meta.url,
);

const matcher = (pattern: string) =>
  new RegExp(`^${pattern.replace(/:[A-Za-z]+/g, '[^/]+')}$`);
function routeIdOf(pathname: string): string | undefined {
  return manifest.routes.find(
    (route) =>
      route.pattern !== '' &&
      (matcher(route.pattern).test(pathname) ||
        (route.listPattern !== undefined &&
          matcher(route.listPattern).test(pathname))),
  )?.id;
}
const isBuilt = (id: string) => existsSync(new URL(`${id}/index.ts`, pages));
// The level-one heading each built page draws. A page built later adds its own entry here, and
// until it does the link check fails on it rather than accepting any heading.
const headingOf = (id: string, namespace: string): string | undefined =>
  ({
    attention: namespace,
    'project-status': 'Project status',
    executions: 'Executions',
    connections: 'Connections',
    namespaces: 'Namespaces',
    clusters: 'Clusters',
    'nexus-endpoints': 'Nexus endpoints',
    'command-journal': 'Command journal',
    'namespace-settings': 'Namespace settings',
  })[id];

test('[attention] the seeded namespace renders without error and every link lands on its page or the placeholder', async ({
  page,
}) => {
  const { namespace } = readLiveState().fixture;
  const base = `/connections/live/namespaces/${encodeURIComponent(namespace)}`;
  const response = await visit(page, base);
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole('heading', { level: 1, name: namespace }),
  ).toBeVisible();
  await expect(page.getByText('Some counts could not be read')).toHaveCount(0);
  // Either rows that need attention, or the calm state: both are a finished read.
  await expect(
    page.getByText(/things? needs? you|Nothing needs you in /).first(),
  ).toBeVisible();

  const main = page.getByRole('main');
  const hrefs = [
    ...new Set(
      await main
        .getByRole('link')
        .evaluateAll((links) =>
          links
            .map((link) => link.getAttribute('href') ?? '')
            .filter((href) => href.startsWith('/')),
        ),
    ),
  ];
  expect(hrefs.length).toBeGreaterThan(0);
  for (const href of hrefs) {
    const url = new URL(href, 'http://local');
    const id = routeIdOf(url.pathname);
    expect(id, `${href} matches a route`).toBeDefined();
    const target = await visit(page, href);
    expect(target?.status(), href).toBe(200);
    if (isBuilt(id ?? '')) {
      const heading = headingOf(id ?? '', namespace);
      expect(heading, `${id} has a recorded heading`).toBeDefined();
      await expect(
        page.getByRole('heading', { level: 1, name: heading, exact: true }),
      ).toBeVisible();
      await expect(page.locator('[data-route-status="unbuilt"]')).toHaveCount(
        0,
      );
    } else {
      await expect(
        page.locator('[data-route-status="unbuilt"]'),
      ).toHaveAttribute('data-route-id', id ?? '');
    }
  }
});

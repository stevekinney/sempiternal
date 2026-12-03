import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// M5-C: the product ships every route. Each shipping id except `root` has a kit page and an
// application page at its pattern (and at its list pattern), so the catch-all that renders
// `data-route-status="unbuilt"` never answers a shipped address.

const application = join(import.meta.dirname, '../..');
const manifest = JSON.parse(
  readFileSync(
    join(application, '../../packages/components/route-manifest.json'),
    'utf8',
  ),
) as {
  routes: {
    id: string;
    shipped: boolean;
    kitPage: boolean;
    pattern: string;
    listPattern?: string;
  }[];
};

const pageFile = (pattern: string) =>
  join(
    application,
    'src/routes',
    pattern.replace(/:([A-Za-z]+)/g, '[$1]'),
    '+page.svelte',
  );

const shipping = manifest.routes.filter(
  (route) => route.shipped && route.id !== 'root',
);

test('there are 26 shipping routes besides root', () => {
  expect(shipping.map((route) => route.id)).toHaveLength(26);
});

test.each(shipping)(
  '$id is built: a kit page and an application page at every pattern',
  (route) => {
    expect(route.kitPage).toBe(true);
    for (const pattern of [route.pattern, route.listPattern].filter(
      (value): value is string => value !== undefined,
    ))
      expect(existsSync(pageFile(pattern)), pattern).toBe(true);
  },
);

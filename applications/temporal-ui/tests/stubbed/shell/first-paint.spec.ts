import {
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import { existsSync, readFileSync } from 'node:fs';
import { visit, visitServerRendered } from '../../support/navigation.ts';

// A phone must not first paint the desktop layout. The server renders the page without a window, so
// a layout chosen by a JavaScript media query is the desktop layout in the server's HTML until the
// app hydrates and snaps to the phone one. Every built route is loaded here with JavaScript off, at
// 390 px on a touch phone and at 1280 px, and its first paint is held to what the hydrated page
// draws. `tooling/check-ui-media-queries.ts` is the build-time half of this check.

type Route = {
  id: string;
  pattern: string;
  listPattern?: string;
  kitPage: boolean;
};
const kit = new URL('../../../../../packages/components/', import.meta.url);
const manifest = JSON.parse(
  readFileSync(new URL('route-manifest.json', kit), 'utf8'),
) as { routes: Route[] };

const values: Record<string, string> = {
  connectionId: 'local',
  namespace: 'default',
  endpointId: 'orders-endpoint',
  workflowId: 'order-workflow',
  runId: '01a21820-9e7b-7877-b87b-c12757df64e9',
  activityId: 'order-activity',
  operationId: 'order-operation',
  scheduleId: 'nightly-reconcile',
  jobId: 'terminate-stuck-approvals',
  taskQueue: 'orders',
  taskType: 'workflow',
  workerInstanceKey: 'worker-1',
};
const resolve = (pattern: string) =>
  pattern.replace(/:([A-Za-z]+)/g, (_, name: string) => {
    const value = values[name];
    if (value === undefined) throw new Error(`No sample value for :${name}`);
    return value;
  });

// Every route the application builds: a route is built once its kit page exists, the same test
// `tooling/check-ui-routes.ts` applies, and the root redirects the chooser. The run's own tabs are
// pages under the run.
const patterns = new Set<string>(['/']);
for (const route of manifest.routes) {
  if (route.pattern === '' || !route.kitPage) continue;
  if (!existsSync(new URL(`src/pages/${route.id}/index.ts`, kit))) continue;
  patterns.add(route.pattern);
  if (route.listPattern !== undefined) patterns.add(route.listPattern);
}
// A page of the design the application has not built is a built route too: its placeholder sits in
// the same shell.
const paths = [
  ...[...patterns].map(resolve),
  '/connections/local/namespaces/default/settings',
];

type Layout = {
  rail: boolean;
  menu: boolean;
  main: { x: number; width: number };
  top: { y: number; height: number };
  heading: { x: number; y: number; width: number } | null;
  overflow: number;
  brokenWords: string[];
  /** Column labels of a loading placeholder that are wider than their column, so print over the next. */
  spilledLabels: string[];
  /**
   * Every table on the page: whether its header is out of the layout (the stacked form), the label
   * its body cells print, and the box of its wrapper and each of its rows. Cinder chooses a table's
   * form with a container query, so the server's HTML is already the form the width calls for.
   */
  tables: {
    stacked: boolean;
    unlabelled: number;
    scroll: { top: number; height: number };
    rows: { top: number; height: number }[];
  }[];
};

/** Measures the shell and the page heading, in the page. */
async function layoutOf(page: Page): Promise<Layout> {
  return page.evaluate(() => {
    const shown = (element: Element | null) =>
      element !== null &&
      element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility !== 'hidden';
    const box = (element: Element) => element.getBoundingClientRect();
    const rail = document.querySelector('.shell .body > .rail');
    const menu = [...document.querySelectorAll('.shell header button')].find(
      (button) =>
        /^Pages$/.test(
          (
            button.getAttribute('aria-label') ??
            button.textContent ??
            ''
          ).trim(),
        ),
    );
    const main = document.querySelector('#main');
    const top = document.querySelector('.shell > header');
    const heading = document.querySelector('#main h1');
    if (main === null || top === null) throw new Error('The shell is missing');
    // A word that wraps in the middle spans two lines, so its client rectangles have two tops.
    const brokenWords: string[] = [];
    if (heading !== null) {
      const walker = document.createTreeWalker(heading, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        for (const match of (node.textContent ?? '').matchAll(/\S+/g)) {
          const range = document.createRange();
          range.setStart(node, match.index ?? 0);
          range.setEnd(node, (match.index ?? 0) + match[0].length);
          const rectangles = [...range.getClientRects()].filter(
            (rectangle) => rectangle.width > 1,
          );
          const tops = new Set(rectangles.map((r) => Math.round(r.top)));
          if (tops.size > 1) brokenWords.push(match[0]);
        }
      }
    }
    const spilledLabels = [
      ...document.querySelectorAll('[data-state-gate] .loading th'),
    ]
      .filter(
        (label) =>
          label.getClientRects().length > 0 &&
          label.scrollWidth > label.clientWidth + 1,
      )
      .map((label) => (label.textContent ?? '').trim());
    const headingBox = heading === null ? null : box(heading);
    const rounded = (element: Element) => ({
      top: Math.round(box(element).top + scrollY),
      height: Math.round(box(element).height),
    });
    const tables = [...document.querySelectorAll('#main .cinder-table')]
      .filter((table) => table.getClientRects().length > 0)
      .map((table) => {
        const header = table.querySelector(':scope > thead');
        const scroll = table.closest('.cinder-table-scroll') ?? table;
        return {
          // A stacked table's header is clipped to 1px, whatever the width.
          stacked: header !== null && box(header).width <= 1,
          // A body cell in a stacked table prints its column's label, which is in the server's HTML.
          unlabelled: [
            ...table.querySelectorAll(
              ':scope > tbody > tr > td:not(.cinder-table__cell--selection)',
            ),
          ].filter(
            (cell) =>
              !cell.hasAttribute('data-cinder-stack-label') &&
              (cell.textContent ?? '').trim() !== '',
          ).length,
          scroll: rounded(scroll),
          rows: [...table.querySelectorAll(':scope > tbody > tr')].map(rounded),
        };
      });
    return {
      rail: shown(rail),
      menu: shown(menu ?? null),
      main: {
        x: Math.round(box(main).left),
        width: Math.round(box(main).width),
      },
      top: {
        y: Math.round(box(top).top + scrollY),
        height: Math.round(box(top).height),
      },
      heading:
        headingBox === null
          ? null
          : {
              x: Math.round(headingBox.left),
              y: Math.round(headingBox.top + scrollY),
              width: Math.round(headingBox.width),
            },
      overflow:
        document.documentElement.scrollWidth -
        document.documentElement.clientWidth,
      brokenWords,
      spilledLabels,
      tables,
    };
  });
}

/**
 * Pairs of controls whose boxes intersect. A Cinder table chooses its phone form in CSS, so its
 * server HTML is already stacked; controls painting over each other (a wide table clipped by its
 * card, say) is the fault the first paint must never have.
 */
async function overlappingControls(page: Page): Promise<string[]> {
  return page.evaluate(() => {
    const controls = [
      ...document.querySelectorAll(
        'a[href], button, input, select, textarea, [role="button"], [role="link"]',
      ),
    ].filter((element) => {
      const rectangle = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      return (
        rectangle.width > 0 &&
        rectangle.height > 0 &&
        style.visibility !== 'hidden' &&
        style.display !== 'none'
      );
    });
    const found: string[] = [];
    for (let first = 0; first < controls.length; first += 1)
      for (let second = first + 1; second < controls.length; second += 1) {
        const one = controls[first] as Element;
        const other = controls[second] as Element;
        if (one.contains(other) || other.contains(one)) continue;
        const a = one.getBoundingClientRect();
        const b = other.getBoundingClientRect();
        const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (width > 1 && height > 1)
          found.push(
            `"${(one.textContent ?? '').trim().slice(0, 30)}" and "${(other.textContent ?? '').trim().slice(0, 30)}"`,
          );
      }
    return found;
  });
}

async function open(
  browser: Browser,
  baseURL: string,
  phone: boolean,
  script: boolean,
  colorScheme: 'light' | 'dark' = 'light',
): Promise<BrowserContext> {
  const context = await browser.newContext({
    baseURL,
    colorScheme,
    viewport: phone
      ? { width: 390, height: 844 }
      : { width: 1280, height: 800 },
    hasTouch: phone,
    isMobile: phone,
    javaScriptEnabled: script,
  });
  if (script) {
    // The gateway never answers, so the hydrated page stays in its loading shape and is compared
    // with the server's loading shape rather than with data.
    await context.route('**/temporal/*', () => new Promise(() => undefined));
  }
  return context;
}

// Dark is read at 390 as well, where every table is stacked from the first paint.
for (const [name, phone, scheme] of [
  ['390 px touch', true, 'light'],
  ['390 px touch in dark', true, 'dark'],
  ['1280 px', false, 'light'],
] as const) {
  test.describe(`first paint with JavaScript off at ${name}`, () => {
    for (const path of paths) {
      test(`[shell] ${path} first paints the layout it hydrates to${scheme === 'dark' ? ' in dark' : ''}`, async ({
        browser,
      }, info) => {
        const baseURL = String(info.project.use.baseURL);
        const server = await open(browser, baseURL, phone, false, scheme);
        const hydrated = await open(browser, baseURL, phone, true, scheme);
        try {
          const first = await server.newPage();
          await visitServerRendered(first, path);
          const painted = await layoutOf(first);
          const second = await hydrated.newPage();
          await visit(second, path);
          const settled = await layoutOf(second);

          // The server's HTML already has the structure the width calls for.
          expect(painted.rail, 'the page rail').toBe(!phone);
          expect(painted.menu, 'the menu button').toBe(phone);
          expect(painted.overflow, 'horizontal overflow').toBeLessThanOrEqual(
            0,
          );
          expect(
            painted.brokenWords,
            'words the heading breaks mid-word',
          ).toEqual([]);
          expect(
            painted.spilledLabels,
            'placeholder labels over their neighbours',
          ).toEqual([]);
          if (phone) {
            // Full width: the viewport less a 16 px gutter each side.
            expect(painted.main.x).toBe(16);
            expect(painted.main.width).toBeGreaterThanOrEqual(390 - 32 - 1);
          } else {
            expect(painted.main.x).toBeGreaterThanOrEqual(250);
          }
          expect(
            await overlappingControls(first),
            'overlapping controls',
          ).toEqual([]);

          // A table is stacked on a phone in the server's HTML: the header is out of the layout and
          // every body cell holds its column's label, and the table's rows sit where hydration
          // leaves them (Cinder chooses the form in CSS, so nothing moves when the app runs).
          if (phone)
            for (const table of painted.tables) {
              expect(table.stacked, 'a table is stacked at 390 px').toBe(true);
              expect(
                table.unlabelled,
                'body cells without their column label',
              ).toBe(0);
            }
          expect(painted.tables, 'table and row boxes').toEqual(settled.tables);

          // And it is the layout the hydrated page draws.
          expect(painted.rail).toBe(settled.rail);
          expect(painted.menu).toBe(settled.menu);
          expect(painted.main).toEqual(settled.main);
          expect(painted.top).toEqual(settled.top);
          if (painted.heading !== null && settled.heading !== null) {
            expect(painted.heading.x).toBe(settled.heading.x);
            expect(painted.heading.y).toBe(settled.heading.y);
          }
        } finally {
          await server.close();
          await hydrated.close();
        }
      });
    }

    test('[shell] the run page first paints a title placeholder, not the workflow id', async ({
      browser,
    }, info) => {
      const server = await open(
        browser,
        String(info.project.use.baseURL),
        phone,
        false,
      );
      try {
        const page = await server.newPage();
        await visitServerRendered(
          page,
          `/connections/local/namespaces/default/workflows/order-workflow/runs/${values.runId}`,
        );
        const title = page.getByRole('heading', { level: 1 });
        await expect(title).not.toContainText('order-workflow');
        await expect(title.locator('.cinder-skeleton')).toBeVisible();
      } finally {
        await server.close();
      }
    });
  });
}

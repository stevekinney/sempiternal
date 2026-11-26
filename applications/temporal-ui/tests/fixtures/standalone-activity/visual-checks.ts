// The visual checks both standalone routes share: the four every route gets (a 390x844 touch phone
// and a 1280x800 desktop, each in light and dark) and the same four for each state the page can
// show. Every title is spelled out by this one function so the design audit can find it, and every
// check measures the layout, the touch targets on the phone, and keeps a screenshot under
// `test-results/` for the milestone's design review.

import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';

const viewports = [
  { width: 390, height: 844, name: 'phone', touch: true },
  { width: 1280, height: 800, name: 'desktop', touch: false },
] as const;
const schemes = ['light', 'dark'] as const;

export type VisualState = {
  /** `completed`, `held back`: the words in the test title and the file name. */
  name: string;
  /** Installs the stubs this state needs. */
  fixture: (page: Page) => Promise<void>;
  /** Shows the state, once the page is on screen. */
  ready: (page: Page) => Promise<void>;
};

/**
 * Every button a finger must hit has a 44 px region that takes it, measured by what the browser
 * answers to a point in each direction from the button's centre. A Button on a coarse pointer
 * paints smaller and reaches 44 px through a hit region that takes no layout space, so the painted
 * box is not the measure.
 */
async function assertTouchTargets(page: Page): Promise<void> {
  const small = await page.evaluate(() => {
    const found: string[] = [];
    // The Fields and JSON switch and the copy control inside a payload card belong to Cinder's
    // PayloadInspector, which paints them smaller than 44 px on a touch screen; that is reported
    // to Cinder and not worked around here.
    // Behind an open modal dialog (a plan review as a bottom sheet) the page is inert, so only
    // what the sheet holds can be pressed.
    const modal = document.querySelector(
      'dialog[open][data-cinder-modal="true"]',
    );
    const controls = [
      ...document.querySelectorAll(
        'main button, main [role="button"], dialog[open] button',
      ),
    ].filter((element) => {
      if (element.closest('.cinder-payload-inspector') !== null) return false;
      if (modal !== null && !modal.contains(element)) return false;
      const box = element.getBoundingClientRect();
      return (
        box.width > 0 &&
        box.height > 0 &&
        getComputedStyle(element).visibility !== 'hidden'
      );
    });
    for (const element of controls) {
      element.scrollIntoView({ block: 'center', behavior: 'instant' });
      const box = element.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      const hits = (dx: number, dy: number) => {
        const target = document.elementFromPoint(x + dx, y + dy);
        return target !== null && element.contains(target);
      };
      const reach = (dx: number, dy: number) => {
        let steps = 0;
        while (steps < 60 && hits(dx * (steps + 1), dy * (steps + 1)))
          steps += 1;
        return steps;
      };
      const height = reach(0, -1) + reach(0, 1) + 1;
      const width = reach(-1, 0) + reach(1, 0) + 1;
      if (height < 44 || width < 44)
        found.push(
          `${element.getAttribute('aria-label') ?? element.textContent?.trim().slice(0, 40)} reaches ${width}x${height}`,
        );
    }
    return found;
  });
  expect(small, 'every button reaches 44 px each way').toEqual([]);
}

async function settle(page: Page) {
  // A section that opens by itself animates its height, so the page is measured only once its
  // height has held still for ten frames.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        let height = -1;
        let still = 0;
        const frame = () => {
          const next = document.documentElement.scrollHeight;
          still = next === height ? still + 1 : 0;
          height = next;
          if (still >= 10) resolve();
          else requestAnimationFrame(frame);
        };
        frame();
      }),
  );
}

export function defineStandaloneVisualChecks(options: {
  routeId: string;
  path: string;
  /**
   * The four titles every route gets, in the order phone light, phone dark, desktop light and
   * desktop dark. The spec writes them out so the design audit finds each one verbatim.
   */
  titles: readonly [string, string, string, string];
  /** The page as the design draws it: the four checks every route gets. */
  base: Omit<VisualState, 'name'>;
  states: VisualState[];
}): void {
  const { routeId, path, titles, base, states } = options;
  let index = 0;
  for (const viewport of viewports) {
    for (const colorScheme of schemes) {
      const size = `${viewport.width}x${viewport.height}`;
      const run = (
        title: string,
        file: string,
        state: Omit<VisualState, 'name'>,
      ) =>
        test.describe(title, () => {
          test.use({
            viewport: { width: viewport.width, height: viewport.height },
            colorScheme,
            timezoneId: 'UTC',
            locale: 'en-US',
            ...(viewport.touch ? { hasTouch: true, isMobile: true } : {}),
          });
          test(title, async ({ page }, testInfo) => {
            await state.fixture(page);
            await visit(page, path);
            await state.ready(page);
            await settle(page);
            // A plan review slides in; it is measured only once it has stopped moving.
            await animationsFinished(page.locator('body'));
            await expect(page.locator('main')).toBeVisible();
            await assertNoOverlap(page);
            if (viewport.touch) await assertTouchTargets(page);
            // The narrow top bar sticks to the top, which a full-page capture paints over the
            // middle of the page; it is laid out in flow for the capture so the whole page reads.
            await page.addStyleTag({
              content: '.top.narrow { position: static !important; }',
            });
            await page.screenshot({
              path: testInfo.outputPath(
                `${file}-${viewport.name}-${colorScheme}.png`,
              ),
              fullPage: true,
            });
          });
        });
      run(titles[index++] as string, routeId, base);
      for (const state of states)
        run(
          `[${routeId}] the ${state.name} state has no layout problems at ${size} in ${colorScheme}`,
          `${routeId}-${state.name.replaceAll(' ', '-')}`,
          state,
        );
    }
  }
}

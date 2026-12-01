// The visual checks both standalone routes share: the four every route gets (a 390x844 touch phone
// and a 1280x800 desktop, each in light and dark) and the same four for each state the page can
// show. Every title is spelled out by this one function so the design audit can find it, and every
// check measures the layout, the touch targets on the phone, and keeps a screenshot under
// `test-results/` for the milestone's design review.

import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import { scrollPage } from '../../support/scroll.ts';
import {
  assertTouchTargets,
  defineTouchTargetChecks,
} from '../../support/touch-targets.ts';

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
  // Beside the layout checks, the page and each state are measured for touch targets at 390 and 768.
  defineTouchTargetChecks({ routeId, path, ...base });
  for (const state of states)
    defineTouchTargetChecks({
      routeId: `${routeId} ${state.name}`,
      path,
      fixture: state.fixture,
      ready: state.ready,
    });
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
            // The overlap check ends scrolled down, and a full-page capture paints the sticky top bar
            // wherever the viewport was, over the middle of the page. The capture is taken from the
            // top, where a person arrives, so the bar sits above the title as it does on screen.
            await scrollPage(page, 'top');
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

// The captures a run page's design review reads: one state at 390 and 768 on a touch screen and at
// 1280, in light and dark. Each is measured (no overlap, and where the screen is touch every control
// reaches 44 px) and its screenshot is kept under test-results/ for the review. A run page's visual
// spec is a few lines, so layout feedback applies to every run page.

import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from '../../support/animation.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import { scrollPage } from '../../support/scroll.ts';
import {
  assertTouchTargets,
  defineTouchTargetChecks,
} from '../../support/touch-targets.ts';

export const captureViewports = [
  { width: 390, height: 844, touch: true },
  { width: 768, height: 1024, touch: true },
  { width: 1280, height: 800, touch: false },
] as const;

export type RunCapture = {
  /** Names the capture file and the tests. */
  id: string;
  path: string;
  fixture: (page: Page) => Promise<void>;
  /** What the page shows when it is ready to be measured. */
  ready: (page: Page) => Promise<void>;
};

export function defineRunCaptures({ id, path, fixture, ready }: RunCapture) {
  // Every run route and every state of it is measured for its page rhythm (R1 to R7), through the
  // helper every other route uses, so a run page cannot be added without the guard reaching it.
  defineTouchTargetChecks({ routeId: id, path, fixture, ready });
  for (const viewport of captureViewports) {
    for (const colorScheme of ['light', 'dark'] as const) {
      const title = `[${id}] has no layout problems at ${viewport.width} in ${colorScheme}${viewport.touch ? ' on a touch screen' : ''}`;
      test.describe(title, () => {
        test.use({
          viewport: { width: viewport.width, height: viewport.height },
          colorScheme,
          hasTouch: viewport.touch,
          isMobile: viewport.touch,
          timezoneId: 'UTC',
          locale: 'en-US',
        });
        test(title, async ({ page }, testInfo) => {
          await fixture(page);
          await visit(page, path);
          await ready(page);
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
          await animationsFinished(page.locator('body'));
          await expect(page.locator('main')).toBeVisible();
          await assertNoOverlap(page);
          await scrollPage(page, 'top');
          await page.screenshot({
            path: testInfo.outputPath(
              `${id}-${viewport.width}-${colorScheme}.png`,
            ),
            fullPage: true,
          });
          if (viewport.touch) await assertTouchTargets(page);
        });
      });
    }
  }
}

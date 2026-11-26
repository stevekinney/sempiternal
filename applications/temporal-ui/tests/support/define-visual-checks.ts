// Generates the four visual checks every route gets: 390x844 and 1280x800, each in light and dark,
// beside the touch-target checks and the page-rhythm checks (see page-rhythm.ts).
// A route's visual spec is a few lines, so layout feedback applies to every similar page.

import { expect, test, type Page } from '@playwright/test';
import { animationsFinished } from './animation.ts';
import { assertNoOverlap } from './layout-assertions.ts';
import { visit } from './navigation.ts';
import { definePageRhythmChecks } from './page-rhythm.ts';
import { defineTouchTargetChecks } from './touch-targets.ts';

export const visualViewports = [
  { name: 'phone', width: 390, height: 844 },
  { name: 'desktop', width: 1280, height: 800 },
] as const;
export const visualSchemes = ['light', 'dark'] as const;

export type VisualCheckOptions = {
  routeId: string;
  path: string;
  /** Installs the stubs the page reads, and may wait for the page to settle. */
  fixture?: (page: Page) => Promise<void>;
  /** A locator the page must show before it is measured. */
  ready?: (page: Page) => Promise<void>;
};

export function defineVisualChecks({
  routeId,
  path,
  fixture,
  ready,
}: VisualCheckOptions): void {
  // Beside the layout checks, every route is measured for touch targets at 390 and 768.
  defineTouchTargetChecks({ routeId, path, fixture, ready });
  // And for the page's rhythm: section steps, left edge, proximity and table columns.
  definePageRhythmChecks({ routeId, path, fixture, ready });
  for (const viewport of visualViewports) {
    for (const colorScheme of visualSchemes) {
      test.describe(`[${routeId}] ${viewport.width}x${viewport.height} ${colorScheme}`, () => {
        test.use({
          viewport: { width: viewport.width, height: viewport.height },
          colorScheme,
        });
        test(`[${routeId}] has no layout problems at ${viewport.width}x${viewport.height} in ${colorScheme}`, async ({
          page,
        }, testInfo) => {
          await fixture?.(page);
          await visit(page, path);
          await ready?.(page);
          // A section that opens by itself animates its height, so the page is measured only once
          // its height has held still for ten frames.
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
          // A drawer or panel that opens slides in; it is measured only once it has stopped moving.
          await animationsFinished(page.locator('body'));
          await expect(page.locator('main')).toBeVisible();
          await assertNoOverlap(page);
          // Kept under test-results/ for the milestone's design review.
          await page.screenshot({
            path: testInfo.outputPath(
              `${routeId}-${viewport.name}-${colorScheme}.png`,
            ),
            fullPage: true,
          });
        });
      });
    }
  }
}

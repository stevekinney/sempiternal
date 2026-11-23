import { expect, test } from '@playwright/test';
import {
  assertChartsAreDrawn,
  assertNoHorizontalScroll,
  assertNoOverlap,
} from '../../support/layout-assertions.ts';

// Negative controls: each check must fail on a page built to break it, and pass on a sound page.
test('assertNoOverlap passes on a sound page', async ({ page }) => {
  await page.setContent(
    '<main><button>One</button> <button>Two</button></main>',
  );
  await assertNoOverlap(page);
});

test('assertNoOverlap fails for two overlapping buttons', async ({ page }) => {
  await page.setContent(
    '<main><button style="position:absolute;left:10px;top:10px;width:120px;height:40px">One</button><button style="position:absolute;left:60px;top:20px;width:120px;height:40px">Two</button></main>',
  );
  await expect(assertNoOverlap(page)).rejects.toThrow(/overlapping controls/);
});

test('the horizontal scroll check fails for a 2000 px wide child', async ({
  page,
}) => {
  await page.setViewportSize({ width: 800, height: 600 });
  await page.setContent(
    '<main><div style="width:2000px;height:20px;background:#ccc">wide</div></main>',
  );
  await expect(assertNoHorizontalScroll(page)).rejects.toThrow(
    /horizontal page scroll/,
  );
});

test('the chart check fails for an svg with zero size', async ({ page }) => {
  await page.setContent(
    '<main><svg role="img" aria-label="Runs over time" width="0" height="0"></svg></main>',
  );
  await expect(assertChartsAreDrawn(page)).rejects.toThrow(
    /chart with zero size/,
  );
});

test('the chart check fails for a chart with no text alternative', async ({
  page,
}) => {
  await page.setContent(
    '<main><svg role="img" width="100" height="50"></svg></main>',
  );
  await expect(assertChartsAreDrawn(page)).rejects.toThrow(
    /without a text alternative/,
  );
});

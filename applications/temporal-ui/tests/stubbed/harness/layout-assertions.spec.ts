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

test('assertNoOverlap lets a control scrolled under a sticky bar be, and still fails the same overlap at the top of the page', async ({
  page,
}) => {
  const bar =
    '<header style="position:sticky;top:0;height:40px;background:#eee"><button>Menu</button></header>';
  const rows =
    '<div style="height:1500px"><button style="position:absolute;top:25px;height:30px">Row</button></div>';
  await page.setContent(`<main>${bar}${rows}</main>`);
  // At the top the row's button and the bar's button overlap, and that is a fault.
  await expect(assertNoOverlap(page)).rejects.toThrow(/overlapping controls/);
  await page.setContent(
    `<main>${bar}<div style="height:1500px"><button style="position:absolute;top:1025px;height:30px">Row</button></div></main>`,
  );
  await page.evaluate(() => window.scrollTo(0, 1000));
  // Scrolled, the same row sits partly beneath the pinned bar, which covers it by design.
  await assertNoOverlap(page);
  // Two controls that are both unpinned still overlap when the page is scrolled.
  await page.setContent(
    '<main><div style="height:3000px"><button style="position:absolute;left:10px;top:1010px;width:120px;height:40px">One</button><button style="position:absolute;left:60px;top:1020px;width:120px;height:40px">Two</button></div></main>',
  );
  await page.evaluate(() => window.scrollTo(0, 1000));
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

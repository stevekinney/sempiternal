import { expect, test } from '@playwright/test';
import {
  assertChartsAreDrawn,
  assertNoHorizontalScroll,
  assertNoOverlap,
} from '../../support/layout-assertions.ts';
import { scrollPage } from '../../support/scroll.ts';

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

// A phone viewport is laid out at 980px without a viewport tag, which makes a short page fit; the
// pages below carry the tag and are taller than any screen, so they scroll.
const sticky =
  '<header style="position:sticky;top:0;height:40px;background:#eee"><button>Menu</button></header>';
const tall = (body: string) =>
  `<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><main>${sticky}<div style="height:6000px;position:relative">${body}</div></main></body>`;

test('assertNoOverlap catches a control under a sticky header at the top of the page and at any scroll offset', async ({
  page,
}) => {
  // At the top the row's button and the bar's button overlap.
  await page.setContent(
    tall(
      '<button style="position:absolute;top:-25px;height:30px;left:0">Row</button>',
    ),
  );
  await expect(assertNoOverlap(page)).rejects.toThrow(/overlapping controls/);
  // Scrolled, a row that stops 8px under the header's top edge is the same fault. A page that
  // stops there has to leave the header room, and the check does not look away from it.
  await scrollPage(page, 2000);
  await page.evaluate(() => {
    const host = document.querySelector('div') as HTMLElement;
    const row = document.createElement('button');
    row.textContent = 'Row';
    row.style.cssText = `position:absolute;left:0;height:30px;top:${8 - host.getBoundingClientRect().top}px`;
    host.appendChild(row);
  });
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(0);
  await expect(assertNoOverlap(page)).rejects.toThrow(/overlapping controls/);
  // Two controls that are both unpinned still overlap when the page is scrolled.
  await page.setContent(
    tall(
      '<button style="position:absolute;left:10px;top:2010px;width:120px;height:40px">One</button><button style="position:absolute;left:60px;top:2020px;width:120px;height:40px">Two</button>',
    ),
  );
  await scrollPage(page, 2000);
  await expect(assertNoOverlap(page)).rejects.toThrow(/overlapping controls/);
});

test('assertNoOverlap lets content scrolled under the sticky header be only when a page asks to be read scrolled, and never lets a docked bar cover it', async ({
  page,
}) => {
  const underHeader =
    '<button style="position:absolute;left:0;top:1968px;height:30px">Row</button>';
  await page.setContent(tall(underHeader));
  await scrollPage(page, 2000);
  // The row sits partly beneath the header, which covers it by design when a person scrolls.
  await expect(assertNoOverlap(page)).rejects.toThrow(/overlapping controls/);
  await assertNoOverlap(page, { contentMayScrollUnderHeader: true });
  // A docked bar that covers a row is a fault whatever the page asks for.
  await page.setContent(
    tall(
      `${underHeader}<div style="position:fixed;bottom:0;left:0;height:50px"><button>Delete</button></div><button style="position:absolute;left:0;top:2800px;height:30px">Last</button>`,
    ),
  );
  await scrollPage(page, 2000);
  await page.evaluate(() => {
    const last = [...document.querySelectorAll('button')].find(
      (button) => button.textContent === 'Last',
    ) as HTMLElement;
    const host = last.parentElement as HTMLElement;
    last.style.top = `${window.innerHeight - 45 - host.getBoundingClientRect().top}px`;
  });
  await expect(
    assertNoOverlap(page, { contentMayScrollUnderHeader: true }),
  ).rejects.toThrow(/Last.*Delete|Delete.*Last/);
  // Two controls that are both pinned are checked as always.
  await page.setContent(
    tall(
      '<header style="position:fixed;top:10px;left:0;height:40px"><button>Other</button></header>',
    ),
  );
  await scrollPage(page, 2000);
  await expect(
    assertNoOverlap(page, { contentMayScrollUnderHeader: true }),
  ).rejects.toThrow(/overlapping controls/);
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

import { expect, test } from '@playwright/test';
import {
  assertChartsAreDrawn,
  assertNoHorizontalScroll,
  assertNoOverlap,
  assertNoOverlapWhereItIsRead,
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

const docked = (body: string) =>
  `${body}<div style="position:fixed;bottom:0;left:0;height:50px"><button>Delete</button></div>`;

test('the check where a page is read never sets the header aside at the top, at the end only the header band, and a docked bar never', async ({
  page,
}) => {
  // At the top a control under the header is a fault, whether or not the page is read at its end.
  await page.setContent(
    tall(
      '<button style="position:absolute;top:-25px;height:30px;left:0">Row</button>',
    ),
  );
  await expect(assertNoOverlapWhereItIsRead(page)).rejects.toThrow(
    /overlapping controls/,
  );
  await expect(
    assertNoOverlapWhereItIsRead(page, { atEnd: true }),
  ).rejects.toThrow(/overlapping controls/);

  // At the end a row partly under the header is how a sticky header works: it passes there, and
  // the page, which is clear at the top, passes both positions.
  const underHeader =
    '<button style="position:absolute;left:0;top:1968px;height:30px">Row</button>';
  await page.setContent(tall(underHeader));
  await scrollPage(page, 2000);
  await expect(assertNoOverlap(page)).rejects.toThrow(/overlapping controls/);
  await assertNoOverlap(page, { ignoreStickyHeaderBand: true });
  await page.setContent(tall(underHeader.replace('1968px', '3000px')));
  await assertNoOverlapWhereItIsRead(page, { atEnd: true });
  // The same row under the header at the top is still a fault when the page is only read there.
  await page.setContent(tall(underHeader.replace('1968px', '-25px')));
  await expect(assertNoOverlapWhereItIsRead(page)).rejects.toThrow(
    /overlapping controls/,
  );
});

test('only a pinned header is set aside at the end of a page: a pinned bar that is not a header is checked as always', async ({
  page,
}) => {
  await page.setContent(
    '<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><div style="position:sticky;top:0;height:40px"><button>Menu</button></div><div style="height:6000px;position:relative"><button style="position:absolute;left:0;top:1968px;height:30px">Row</button></div></body>',
  );
  await scrollPage(page, 2000);
  await expect(
    assertNoOverlap(page, { ignoreStickyHeaderBand: true }),
  ).rejects.toThrow(/Menu.*Row|Row.*Menu/);
});

test('a docked bar that covers content fails at the top and at the end, and two overlapping controls fail at both', async ({
  page,
}) => {
  const viewportHeight = 600;
  await page.setViewportSize({ width: 800, height: viewportHeight });
  // At the top: a row sitting where the docked bar is.
  await page.setContent(
    tall(
      docked(
        `<button style="position:absolute;left:0;top:${viewportHeight - 45 - 40}px;height:30px">Last</button>`,
      ),
    ),
  );
  await expect(assertNoOverlapWhereItIsRead(page)).rejects.toThrow(
    /Last.*Delete|Delete.*Last/,
  );
  // At the end: a row that is the last thing on the page, under the docked bar.
  await page.setContent(
    tall(
      docked(
        '<button style="position:absolute;left:0;bottom:5px;height:30px">Last</button>',
      ),
    ),
  );
  await assertNoOverlapWhereItIsRead(page);
  await expect(
    assertNoOverlapWhereItIsRead(page, { atEnd: true }),
  ).rejects.toThrow(/Last.*Delete|Delete.*Last/);
  // Two unpinned controls overlapping, at the top and at the end.
  const pair = (top: number) =>
    `<button style="position:absolute;left:10px;top:${top}px;width:120px;height:40px">One</button><button style="position:absolute;left:60px;top:${top + 10}px;width:120px;height:40px">Two</button>`;
  await page.setContent(tall(pair(200)));
  await expect(assertNoOverlapWhereItIsRead(page)).rejects.toThrow(
    /overlapping controls/,
  );
  await expect(
    assertNoOverlapWhereItIsRead(page, { atEnd: true }),
  ).rejects.toThrow(/overlapping controls/);
  // Read at the end alone, with the header band set aside, the pair still fails.
  await scrollPage(page, 'end');
  await expect(
    assertNoOverlap(page, { ignoreStickyHeaderBand: true }),
  ).rejects.toThrow(/One.*Two|Two.*One/);
  // Two controls that are both pinned are checked at the end as always.
  await page.setContent(
    tall(
      '<header style="position:fixed;top:10px;left:0;height:40px"><button>Other</button></header>',
    ),
  );
  await expect(
    assertNoOverlapWhereItIsRead(page, { atEnd: true }),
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

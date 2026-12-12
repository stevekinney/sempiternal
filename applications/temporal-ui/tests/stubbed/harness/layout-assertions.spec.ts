import { expect, test } from '@playwright/test';
import {
  assertChartsAreDrawn,
  assertNoHorizontalScroll,
  assertNoOverlap,
  assertNoOverlapWhereItIsRead,
} from '../../support/layout-assertions.ts';
import { scrollPage } from '../../support/scroll.ts';
import {
  touchCheckTitle,
  touchCheckTitles,
  touchViewports,
} from '../../support/touch-targets.ts';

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

test('assertNoOverlap with a panel scope ignores what sits under the panel and still measures the panel', async ({
  page,
}) => {
  const under =
    '<button style="position:absolute;left:10px;top:10px;width:120px;height:40px">Under</button>';
  const panel = (inner: string) =>
    `<div id="panel" style="position:absolute;left:0;top:0;width:300px;height:200px">${inner}</div>`;
  // A button under the panel is covered by design: the panel's own contents do not touch it.
  await page.setContent(
    `<main>${under}${panel('<button style="position:absolute;left:60px;top:20px;width:100px;height:40px">Add</button>')}</main>`,
  );
  await expect(assertNoOverlap(page)).rejects.toThrow(/overlapping controls/);
  await assertNoOverlap(page, { within: '#panel' });
  // Two controls inside the panel that overlap each other still fail.
  await page.setContent(
    `<main>${under}${panel(
      '<button style="position:absolute;left:160px;top:100px;width:100px;height:40px">One</button><button style="position:absolute;left:200px;top:110px;width:100px;height:40px">Two</button>',
    )}</main>`,
  );
  await expect(assertNoOverlap(page, { within: '#panel' })).rejects.toThrow(
    /overlapping controls/,
  );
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

test('the check where a page is read sets nothing aside: a control under the header fails at the top, whether or not the page is read at its end', async ({
  page,
}) => {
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
  // A row that is clear of the header at the top passes at the top. At the end only the docked bar
  // is asked, so a row that scrolled under the header is not a finding of that question.
  const underHeader =
    '<button style="position:absolute;left:0;top:1968px;height:30px">Row</button>';
  await page.setContent(tall(underHeader));
  await scrollPage(page, 2000);
  await expect(assertNoOverlap(page)).rejects.toThrow(/overlapping controls/);
  await assertNoOverlap(page, { dockedBarOnly: true });
  await assertNoOverlapWhereItIsRead(page, { atEnd: true });
});

test('the docked-bar question at the end of a page excuses nothing the top asks: a pinned bar that is not docked, and two in-flow controls, are not its subject but fail the full check', async ({
  page,
}) => {
  await page.setContent(
    '<!doctype html><meta name="viewport" content="width=device-width"><body style="margin:0"><div style="position:sticky;top:0;height:40px"><button>Menu</button></div><div style="height:6000px;position:relative"><button style="position:absolute;left:0;top:1968px;height:30px">Row</button></div></body>',
  );
  await scrollPage(page, 2000);
  await expect(assertNoOverlap(page)).rejects.toThrow(/Menu.*Row|Row.*Menu/);
  await assertNoOverlap(page, { dockedBarOnly: true });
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
  // The full check at the end of the page still fails the pair.
  await scrollPage(page, 'end');
  await expect(assertNoOverlap(page)).rejects.toThrow(/One.*Two|Two.*One/);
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

// The 768 captures are read in both colour schemes before a design review is written, so every route
// that is measured for touch produces the tablet in light and in dark, as it does the phone.
// The title of a check is built from its screen and scheme directly, so a new screen or scheme whose
// description ends the same way cannot be given another's title. Negative control: two screens that
// differ only in height, and two schemes, each get their own.
test('a touch check takes its title from its own screen and scheme', () => {
  const titles = [
    touchCheckTitle('workers', { width: 390, height: 844 }, 'light'),
    touchCheckTitle('workers', { width: 390, height: 900 }, 'light'),
    touchCheckTitle('workers', { width: 390, height: 844 }, 'dark'),
    touchCheckTitle('workers', { width: 1390, height: 844 }, 'light'),
  ];
  expect(new Set(titles).size).toBe(titles.length);
  expect(titles[3]).toContain('1390x844 in light');
  expect(touchCheckTitles('workers')).toContain(titles[0]);
  expect(touchCheckTitles('workers')).not.toContain(titles[1]);
});

test('the touch checks capture the 768 tablet in light and in dark, as they do the phone', () => {
  const schemes = (name: string) =>
    touchViewports.find((viewport) => viewport.name === name)?.schemes;
  expect(schemes('phone')).toEqual(['light', 'dark']);
  expect(schemes('tablet')).toEqual(['light', 'dark']);
  // And a route's checks carry a title for each of them: the four a route registers are the phone and
  // the tablet, each in light and in dark.
  expect(touchCheckTitles('workers')).toEqual([
    '[workers] every control reaches 24 px where a touch lands at 390x844 in light',
    '[workers] every control reaches 24 px where a touch lands at 390x844 in dark',
    '[workers] every control reaches 24 px where a touch lands at 768x1024 in light',
    '[workers] every control reaches 24 px where a touch lands at 768x1024 in dark',
  ]);
});

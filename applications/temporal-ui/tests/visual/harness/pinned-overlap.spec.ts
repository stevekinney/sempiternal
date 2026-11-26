import { expect, test } from '@playwright/test';
import { scrollPage } from '../../support/scroll.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';

// A sticky bar passes over what scrolls under it, which is not a layout fault, but only once the
// page has scrolled; two controls that overlap on a page at its top are still reported.
const markup = `<div style="height:2000px"><header style="position:sticky;top:0;height:40px"><button style="height:40px">Bar</button></header><main><button style="margin-top:300px;height:40px">Row</button></main></div>`;

test('[layout] a sticky bar over scrolled content is not an overlap, and a real overlap at the top still is', async ({
  page,
}) => {
  await page.setContent(markup);
  await scrollPage(page, 280);
  // The row now sits under the sticky bar's box.
  await assertNoOverlap(page);
  await scrollPage(page, 'top');
  await page.evaluate(() => {
    const row = document.querySelector('main button') as HTMLElement;
    row.style.marginTop = '0px';
    row.style.position = 'relative';
    row.style.top = '-30px';
  });
  await expect(assertNoOverlap(page)).rejects.toThrow(/overlapping controls/);
});

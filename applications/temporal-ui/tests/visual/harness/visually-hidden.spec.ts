import { expect, test } from '@playwright/test';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';

// The layout check must not report text hidden on purpose for assistive technology, which Cinder
// uses for a stacked table's header row, and must still report text that is cut by accident.
test('[layout] visually hidden text is not reported as clipped, and cut text still is', async ({
  page,
}) => {
  await visit(page, '/connections');
  await page.evaluate(() => {
    const hidden = document.createElement('div');
    hidden.textContent = 'A header row kept for screen readers only';
    hidden.setAttribute(
      'style',
      'position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap',
    );
    document.querySelector('main')?.append(hidden);
  });
  await assertNoOverlap(page);
  await page.evaluate(() => {
    const cut = document.createElement('div');
    cut.textContent =
      'A sentence far too long for the narrow box that holds it on purpose';
    cut.setAttribute('style', 'width:40px;overflow:hidden;white-space:nowrap');
    document.querySelector('main')?.append(cut);
  });
  await expect(assertNoOverlap(page)).rejects.toThrow(/clipped text/);
});

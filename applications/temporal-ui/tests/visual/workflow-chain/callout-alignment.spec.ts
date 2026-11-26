import { expect, test, type Page } from '@playwright/test';
import {
  buildMoves,
  chainHandlers,
  chainPath,
} from '../../fixtures/workflow-chain/stub-data.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// A callout shares the start edge of the page heading and the section heading around it, and its
// end edge is the table's, at every width the page is read at.
const widths = [390, 900, 1000, 1100, 1200, 1280];

const edgesOf = async (page: Page, selector: string) => {
  const box = await page.locator(selector).first().boundingBox();
  if (box === null) throw new Error(`${selector} is not rendered`);
  return { left: box.x, right: box.x + box.width };
};

for (const width of widths) {
  test.describe(`[workflow-chain] callouts ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`the trace callout shares the heading and table edges at ${width}px`, async ({
      page,
    }) => {
      await installGatewayStub(page, chainHandlers({ runs: buildMoves }));
      await visit(page, chainPath);
      await expect(
        page.getByRole('table', { name: 'Relations between runs' }),
      ).toBeVisible();
      const heading = await edgesOf(page, 'main h1');
      const callout = await edgesOf(page, 'main .cinder-callout');
      const table = await edgesOf(page, 'main .fit');
      expect(callout.left, 'callout starts at the heading').toBeCloseTo(
        heading.left,
        0,
      );
      expect(callout.left, 'callout starts at the table').toBeCloseTo(
        table.left,
        0,
      );
      expect(callout.right, 'callout ends at the table').toBeCloseTo(
        table.right,
        0,
      );
    });
  });
}

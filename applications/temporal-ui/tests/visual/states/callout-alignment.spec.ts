import { expect, test, type Page } from '@playwright/test';
import { clusterHandlers } from '../../fixtures/clusters/clusters.ts';
import {
  capabilityHandler as namespaceCapabilities,
  listHandler,
} from '../../fixtures/namespaces/stub-data.ts';
import {
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// A callout or alert shares the start edge of the page heading and of the table beside it, with no
// inset of its own, and its end edge is the table's. The inset was seen in a browser pane between
// 900 and 1200 px wide, so the widths between the two named viewports are measured too.
const widths = [390, 900, 1000, 1100, 1200, 1280];

type Edges = { left: number; right: number };
const edgesOf = async (page: Page, selector: string): Promise<Edges> => {
  const box = await page.locator(selector).first().boundingBox();
  if (box === null) throw new Error(`${selector} is not rendered`);
  return { left: box.x, right: box.x + box.width };
};

for (const width of widths) {
  test.describe(`[callouts] ${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    test(`[namespaces] the capability callout shares the heading and table edges at ${width}px`, async ({
      page,
    }) => {
      await installGatewayStub(page, {
        ...listHandler(),
        ...namespaceCapabilities((namespace) =>
          namespace === 'orders'
            ? {
                authorization: 'forbidden',
                capability: undefined,
                dispatch: undefined,
              }
            : {},
        ),
      });
      await visit(page, '/connections/local/namespaces');
      const heading = await edgesOf(page, 'main h1');
      const callout = await edgesOf(
        page,
        '[data-capability-kind] .cinder-callout',
      );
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

    test(`[clusters] the forbidden callout shares the heading edge and runs the column at ${width}px`, async ({
      page,
    }) => {
      await installGatewayStub(page, {
        ...namespaceListHandler(['default']),
        ...clusterHandlers(),
        'cluster.list': () => ({
          error: {
            code: 'FORBIDDEN',
            message: 'No access.',
            retry: 'do-not-retry',
            outcome: 'not-dispatched',
          },
        }),
      });
      await visit(page, '/connections/local/clusters');
      const heading = await edgesOf(page, 'main h1');
      const callout = await edgesOf(
        page,
        '[data-capability-kind] .cinder-callout',
      );
      const column = await edgesOf(page, 'main');
      expect(callout.left, 'callout starts at the heading').toBeCloseTo(
        heading.left,
        0,
      );
      expect(
        callout.right,
        'callout runs to the end of the column',
      ).toBeCloseTo(column.right, 0);
    });
  });
}

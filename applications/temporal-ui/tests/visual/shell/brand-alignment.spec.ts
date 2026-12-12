import { expect, test, type Locator } from '@playwright/test';
import { quietSettingsHandlers } from '../../fixtures/namespace-settings/namespace-settings.ts';
import {
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// The header is one row of app chrome. The brand, the scope control and (on a phone) the menu
// button must share one centre line at every pointer, so no item sits high or low in the row.
const viewports = [
  { width: 1280, height: 800, touch: false },
  { width: 390, height: 844, touch: true },
  // The narrowest phones in use. At 100% text the mark, the scope and the menu button fit one row
  // here too, so the scope never drops under the brand.
  { width: 375, height: 812, touch: true },
  { width: 320, height: 640, touch: true },
];

async function centre(locator: Locator): Promise<number> {
  const box = await locator.boundingBox();
  if (box === null) throw new Error('the header item has no box');
  return box.y + box.height / 2;
}

for (const viewport of viewports) {
  test.describe(`[shell] ${viewport.width}x${viewport.height}`, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.touch,
      isMobile: viewport.touch,
    });
    test(`[shell] the brand, scope and menu button share one centre line at ${viewport.width}x${viewport.height}`, async ({
      page,
    }) => {
      await installGatewayStub(page, {
        ...quietSettingsHandlers(),
        ...namespaceListHandler(['default']),
      });
      await visit(page, '/connections/local/namespaces/default/settings');
      const header = page.locator('header.top');
      const items = [
        header.locator('.brand'),
        header.getByRole('button', { name: /^Namespace:/ }),
      ];
      if (viewport.touch) {
        items.push(header.getByRole('button', { name: 'Pages' }));
        // A control under a finger reaches the 24 px touch minimum, so a press 11.5 px above or
        // below its centre still lands on it.
        for (const item of items.slice(1)) {
          const box = await item.boundingBox();
          if (box === null) throw new Error('the control has no box');
          for (const offset of [-11.5, 11.5]) {
            const reached = await item.evaluate(
              (element, point) =>
                document
                  .elementFromPoint(point.x, point.y)
                  ?.closest('button') === element,
              {
                x: box.x + box.width / 2,
                y: box.y + box.height / 2 + offset,
              },
            );
            expect(reached, `${offset}px from the centre`).toBe(true);
          }
        }
      }
      const centres = await Promise.all(items.map(centre));
      for (const value of centres)
        expect(Math.abs(value - (centres[0] ?? 0))).toBeLessThanOrEqual(0.5);
      // The header is one row: every item's box sits inside the row.
      const row = await header.boundingBox();
      for (const item of items) {
        const box = await item.boundingBox();
        expect(box?.y ?? 0).toBeGreaterThanOrEqual(row?.y ?? 0);
      }
    });
  });
}

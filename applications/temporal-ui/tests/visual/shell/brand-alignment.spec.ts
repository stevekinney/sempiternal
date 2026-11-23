import { expect, test } from '@playwright/test';
import {
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// The switchers stack a label above each control, so a header that only bottom-aligns its items
// puts the brand below the controls' centre line: 3.5 px at 1280 and 11.5 px with 44 px touch
// controls. The brand must share the connection control's centre line at every pointer.
const viewports = [
  { width: 1280, height: 800, touch: false },
  { width: 390, height: 844, touch: true },
];

for (const viewport of viewports) {
  test.describe(`[shell] ${viewport.width}x${viewport.height}`, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.touch,
      isMobile: viewport.touch,
    });
    test(`[shell] the brand sits on the switchers' centre line at ${viewport.width}x${viewport.height}`, async ({
      page,
    }) => {
      await installGatewayStub(page, namespaceListHandler(['default']));
      await visit(page, '/connections/local/namespaces/default/executions');
      const centre = async (selector: string) => {
        const box = await page.locator(selector).first().boundingBox();
        if (box === null) throw new Error(`${selector} has no box`);
        return box.y + box.height / 2;
      };
      const brand = await centre('.brand > *');
      const control = await centre('#connection-switcher');
      expect(Math.abs(brand - control)).toBeLessThanOrEqual(0.5);
    });
  });
}

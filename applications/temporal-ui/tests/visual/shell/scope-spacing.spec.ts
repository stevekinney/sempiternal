import { expect, test } from '@playwright/test';
import { quietSettingsHandlers } from '../../fixtures/namespace-settings/namespace-settings.ts';
import {
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// The scope reads as one path, "local / default", so the slash sits the same distance from both
// trigger faces. Medium triggers with no pull on the slash left it about 18 px from one word and
// 3 px from the other.
for (const viewport of [
  { width: 1280, height: 800, touch: false },
  { width: 390, height: 844, touch: true },
]) {
  test.describe(`[shell] ${viewport.width}x${viewport.height}`, () => {
    test.use({
      viewport: { width: viewport.width, height: viewport.height },
      hasTouch: viewport.touch,
      isMobile: viewport.touch,
    });
    test(`[shell] the scope slash is evenly spaced between its triggers at ${viewport.width}x${viewport.height}`, async ({
      page,
    }) => {
      await installGatewayStub(page, {
        ...quietSettingsHandlers(),
        ...namespaceListHandler(['default']),
      });
      await visit(page, '/connections/local/namespaces/default/settings');
      const box = async (locator: ReturnType<typeof page.locator>) => {
        const found = await locator.boundingBox();
        if (found === null) throw new Error('no box');
        return found;
      };
      const connection = await box(
        page.getByRole('button', { name: /^Connection:/ }),
      );
      const slash = await box(page.locator('.scope .separator'));
      const namespace = await box(
        page.getByRole('button', { name: /^Namespace:/ }),
      );
      const before = slash.x - (connection.x + connection.width);
      const after = namespace.x - (slash.x + slash.width);
      expect(Math.abs(before - after)).toBeLessThanOrEqual(1);
      // The trigger's hover fill and focus ring are drawn on the trigger's box, so a gap of a full
      // space-3 step (12 px) keeps both clear of the slash; on a phone, where the full placeholder
      // needs the room, the step is space-2 (8 px).
      const clear = viewport.width < 480 ? 8 : 12;
      expect(before).toBeGreaterThanOrEqual(clear);
      expect(after).toBeGreaterThanOrEqual(clear);
    });
  });
}

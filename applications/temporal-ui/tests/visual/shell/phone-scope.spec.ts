import { expect, test } from '@playwright/test';
import {
  assertNoHorizontalScroll,
  assertNoOverlap,
} from '../../support/layout-assertions.ts';
import {
  capabilityHandler,
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// At 390 the brand steps back to its mark, and the header names the scope in one trigger: the
// namespace, or "Choose a namespace" before one is chosen. Its kind is in its accessible name.
test.use({
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
});

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(`[shell] the phone header in ${colorScheme}`, () => {
    test.use({ colorScheme });

    test(`[shell] the scope shows its full placeholder beside the mark and nothing overlaps in ${colorScheme}`, async ({
      page,
    }) => {
      await installGatewayStub(page, {
        ...namespaceListHandler(['default']),
        'connection.capabilities': capabilityHandler('direct'),
      });
      await visit(page, '/connections/local/namespaces');
      const header = page.locator('header.top');
      const scope = header.getByRole('navigation', { name: 'Scope' });
      await expect(scope.getByRole('button')).toHaveCount(1);
      const namespace = scope.getByRole('button', {
        name: 'Namespace: none chosen',
      });
      const label = namespace.locator('.label');
      await expect(label).toHaveText('Choose a namespace');
      await expect(label).toBeVisible();
      expect(
        await label.evaluate((node) => node.scrollWidth <= node.clientWidth),
        'the label is not truncated',
      ).toBe(true);
      // The wordmark steps aside: the mark stays, the word is kept for assistive technology only.
      await expect(header.locator('.mark')).toBeVisible();
      const wordmark = await header.locator('.wordmark').boundingBox();
      expect(wordmark?.width ?? 0).toBeLessThanOrEqual(1);
      await expect(header.getByText('Temporal', { exact: true })).toHaveCount(
        1,
      );
      // The scope ends before the menu button begins, and nothing in the header overlaps.
      const scopeBox = await namespace.boundingBox();
      const menuBox = await header
        .getByRole('button', { name: 'Pages' })
        .boundingBox();
      expect((scopeBox?.x ?? 0) + (scopeBox?.width ?? 0)).toBeLessThanOrEqual(
        menuBox?.x ?? 0,
      );
      await assertNoOverlap(page);
      await assertNoHorizontalScroll(page);
    });

    for (const { width, fontSize } of [
      { width: 320, fontSize: '100%' },
      { width: 320, fontSize: '200%' },
      { width: 768, fontSize: '200%' },
    ]) {
      test(`[shell] the scope label fits at ${width}px and ${fontSize} text in ${colorScheme}`, async ({
        page,
      }) => {
        await page.setViewportSize({ width, height: 844 });
        await installGatewayStub(page, {
          ...namespaceListHandler(['default']),
          'connection.capabilities': capabilityHandler('direct'),
        });
        await visit(page, '/connections/local/namespaces');
        await page.evaluate((size) => {
          document.documentElement.style.fontSize = size;
        }, fontSize);
        const namespace = page
          .getByRole('navigation', { name: 'Scope' })
          .getByRole('button', { name: 'Namespace: none chosen' });
        await expect(namespace.locator('.label')).toHaveText(
          'Choose a namespace',
        );
        // The text fits its trigger, and the trigger fits the header: at large text the scope takes
        // a row of its own and the placeholder wraps rather than running out of its box.
        const fits = await namespace.evaluate((trigger) => {
          const label = trigger.querySelector('.label');
          const header = trigger.closest('header');
          if (label === null || header === null) return false;
          const box = trigger.getBoundingClientRect();
          const room = header.getBoundingClientRect();
          return (
            label.scrollWidth <= label.clientWidth &&
            box.left >= room.left - 1 &&
            box.right <= room.right + 1
          );
        });
        expect(fits, 'the trigger text fits').toBe(true);
        await assertNoHorizontalScroll(page);
      });
    }
  });
}

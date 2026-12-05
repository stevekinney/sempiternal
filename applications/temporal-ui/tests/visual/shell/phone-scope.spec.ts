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

// At 390 the brand steps back to its mark so the scope reads "Connection local / Namespace Choose one" in full.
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
      const connection = header.getByRole('button', {
        name: 'Connection: local',
      });
      const namespace = header.getByRole('button', { name: /^Namespace:/ });
      await expect(connection.locator('.label')).toHaveText('local');
      await expect(namespace.locator('.label')).toHaveText('Choose one');
      // The kind of each segment is visible on a phone, not only in an accessible name.
      await expect(connection.locator('.kind')).toBeVisible();
      await expect(connection.locator('.kind')).toHaveText('Connection');
      await expect(namespace.locator('.kind')).toBeVisible();
      await expect(namespace.locator('.kind')).toHaveText('Namespace');
      // Neither segment is cut short: each label's content fits the box that holds it.
      for (const segment of [connection, namespace]) {
        const label = segment.locator('.label');
        await expect(label).toBeVisible();
        expect(
          await label.evaluate((node) => node.scrollWidth <= node.clientWidth),
          'the label is not truncated',
        ).toBe(true);
      }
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
      test(`[shell] the scope labels fit at ${width}px and ${fontSize} text in ${colorScheme}`, async ({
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
        const scope = page.getByRole('navigation', { name: 'Scope' });
        await expect(scope.locator('.kind')).toHaveText([
          'Connection',
          'Namespace',
        ]);
        const namespace = scope.getByRole('button', { name: /^Namespace:/ });
        await expect(namespace.locator('.label')).toHaveText('Choose one');
        for (const trigger of await scope.getByRole('button').all()) {
          const fits = await trigger.locator('.face').evaluate((face) => {
            const label = face.querySelector('.label');
            return (
              face.scrollWidth <= face.clientWidth &&
              label !== null &&
              label.scrollWidth <= label.clientWidth
            );
          });
          expect(
            fits,
            `the trigger text fits ${await trigger.getAttribute('aria-label')}`,
          ).toBe(true);
        }
        await assertNoHorizontalScroll(page);
      });
    }
  });
}

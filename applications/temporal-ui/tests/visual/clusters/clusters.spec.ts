import { expect, test, type Page } from '@playwright/test';
import {
  accepted,
  clusterHandlers,
  planHandlers,
} from '../../fixtures/clusters/clusters.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import {
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// Four checks per route: a phone and a desktop width, each in light and dark. The titles are
// written out so the design audit can find each one verbatim.
const checks = [
  {
    title: '[clusters] has no layout problems at 390x844 in light',
    viewport: { width: 390, height: 844 },
    colorScheme: 'light',
    name: 'phone-light',
  },
  {
    title: '[clusters] has no layout problems at 390x844 in dark',
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    name: 'phone-dark',
  },
  {
    title: '[clusters] has no layout problems at 1280x800 in light',
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    name: 'desktop-light',
  },
  {
    title: '[clusters] has no layout problems at 1280x800 in dark',
    viewport: { width: 1280, height: 800 },
    colorScheme: 'dark',
    name: 'desktop-dark',
  },
] as const;

async function fixture(page: Page) {
  await installGatewayStub(page, {
    ...namespaceListHandler(['default', 'payments']),
    ...clusterHandlers(),
    ...planHandlers(accepted),
  });
}

for (const { title, viewport, colorScheme, name } of checks) {
  test.describe(title, () => {
    test.use({ viewport, colorScheme });
    test(title, async ({ page }, testInfo) => {
      await fixture(page);
      await visit(page, '/connections/local/clusters');
      await expect(page.getByRole('table', { name: 'Clusters' })).toBeVisible();
      await page
        .getByRole('button', { name: 'Review removing standby-west' })
        .click();
      await expect(
        page.getByRole('button', { name: 'Apply plan: Remove cluster' }),
      ).toBeVisible();
      await assertNoOverlap(page);
      await page.screenshot({
        path: testInfo.outputPath(`clusters-${name}.png`),
        fullPage: true,
      });
    });
  });
}

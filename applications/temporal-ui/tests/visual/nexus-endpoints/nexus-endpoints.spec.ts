import { expect, test, type Page } from '@playwright/test';
import {
  endpointHandlers,
  accepted,
  externalEndpoint,
  planHandlers,
  workerEndpoint,
} from '../../fixtures/nexus-endpoints/endpoints.ts';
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
    title: '[nexus-endpoints] has no layout problems at 390x844 in light',
    viewport: { width: 390, height: 844 },
    colorScheme: 'light',
    name: 'phone-light',
  },
  {
    title: '[nexus-endpoints] has no layout problems at 390x844 in dark',
    viewport: { width: 390, height: 844 },
    colorScheme: 'dark',
    name: 'phone-dark',
  },
  {
    title: '[nexus-endpoints] has no layout problems at 1280x800 in light',
    viewport: { width: 1280, height: 800 },
    colorScheme: 'light',
    name: 'desktop-light',
  },
  {
    title: '[nexus-endpoints] has no layout problems at 1280x800 in dark',
    viewport: { width: 1280, height: 800 },
    colorScheme: 'dark',
    name: 'desktop-dark',
  },
] as const;

async function fixture(page: Page) {
  await installGatewayStub(page, {
    ...namespaceListHandler(['default', 'payments']),
    ...endpointHandlers([workerEndpoint, externalEndpoint]),
    ...planHandlers(accepted),
  });
}

for (const { title, viewport, colorScheme, name } of checks) {
  test.describe(title, () => {
    test.use({ viewport, colorScheme });
    test(title, async ({ page }, testInfo) => {
      await fixture(page);
      await visit(page, '/connections/local/nexus-endpoints/endpoint-payments');
      await expect(
        page.getByRole('table', { name: 'Nexus endpoints' }),
      ).toBeVisible();
      await expect(
        page.getByRole('heading', { name: 'Endpoint payments' }),
      ).toBeVisible();
      await page
        .getByRole('button', { name: 'Review deleting notifications' })
        .click();
      await expect(
        page.getByRole('button', { name: 'Apply plan: Delete endpoint' }),
      ).toBeVisible();
      await assertNoOverlap(page);
      await page.screenshot({
        path: testInfo.outputPath(`nexus-endpoints-${name}.png`),
        fullPage: true,
      });
    });
  });
}

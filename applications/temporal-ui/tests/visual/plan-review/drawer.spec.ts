import { expect } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import {
  capabilityHandler,
  listHandler,
  planHandlers,
} from '../../fixtures/namespaces/stub-data.ts';
import {
  accepted,
  clusterHandlers,
  planHandlers as clusterPlanHandlers,
} from '../../fixtures/clusters/clusters.ts';
import { namespaceListHandler } from '../../support/gateway-stub.ts';

// The plan review open under its highlighted row, in light and dark at both viewports. Measured for
// overlap and clipped text; the screenshots are kept for the design review.
defineVisualChecks({
  routeId: 'namespaces-plan-review',
  path: '/connections/local/namespaces',
  fixture: async (page) => {
    await installGatewayStub(page, {
      ...listHandler(),
      ...capabilityHandler(),
      ...planHandlers(() => ({ data: { outcome: 'accepted' } })),
    });
  },
  ready: async (page) => {
    await page.getByRole('button', { name: 'Review delete of lab' }).click();
    await expect(page.locator('section.review')).toBeVisible();
    await expect(page.locator('tr[data-reviewing]')).toHaveCount(1);
    await page.locator('section.review').scrollIntoViewIfNeeded();
    await page.evaluate(() => window.scrollTo(0, 0));
  },
});

defineVisualChecks({
  routeId: 'clusters-plan-review',
  path: '/connections/local/clusters',
  fixture: async (page) => {
    await installGatewayStub(page, {
      ...namespaceListHandler(['default']),
      ...clusterHandlers(),
      ...clusterPlanHandlers(() => accepted()),
    });
  },
  ready: async (page) => {
    await page
      .getByRole('button', { name: 'Review removing standby-west' })
      .click();
    await expect(page.locator('section.review')).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
  },
});

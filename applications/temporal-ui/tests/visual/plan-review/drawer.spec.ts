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
import { scrollPage } from '../../support/scroll.ts';

// The plan review open in its drawer beside the list, with its row marked, in light and dark at both viewports. Measured for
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
    await expect(page.locator('[data-plan-review]')).toBeVisible();
    await expect(page.locator('tr[data-reviewing]')).toHaveCount(1);
    await scrollPage(page, 'top');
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
      .getByRole('button', { name: 'Review removal of standby-west' })
      .click();
    await expect(page.locator('[data-plan-review]')).toBeVisible();
    await scrollPage(page, 'top');
  },
});

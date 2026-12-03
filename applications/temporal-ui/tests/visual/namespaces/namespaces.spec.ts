import { expect } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import {
  capabilityHandler,
  listHandler,
} from '../../fixtures/namespaces/stub-data.ts';

defineVisualChecks({
  routeId: 'namespaces',
  path: '/connections/local/namespaces',
  fixture: async (page) => {
    await installGatewayStub(page, {
      ...listHandler(),
      ...capabilityHandler(),
    });
  },
  ready: async (page) => {
    await expect(
      page.getByRole('table', { name: 'Namespaces on this server' }),
    ).toBeVisible();
  },
});

import { expect } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { quietSettingsHandlers } from '../../fixtures/namespace-settings/namespace-settings.ts';
import {
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';

defineVisualChecks({
  routeId: 'shell',
  path: '/connections/local/namespaces/default/settings',
  fixture: async (page) => {
    // Every page of the namespace is built, so the shell is measured around the one that reads
    // least: Namespace settings of a namespace with nothing custom and no rules.
    await installGatewayStub(page, {
      ...quietSettingsHandlers(),
      ...namespaceListHandler(['default', 'orders']),
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-namespace-settings]')).toBeVisible();
  },
});

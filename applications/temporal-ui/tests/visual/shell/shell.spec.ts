import { expect } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import {
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';

defineVisualChecks({
  routeId: 'shell',
  path: '/connections/local/namespaces/default/executions',
  fixture: async (page) => {
    await installGatewayStub(page, namespaceListHandler(['default', 'orders']));
  },
  ready: async (page) => {
    await expect(page.getByText('This page is not built yet')).toBeVisible();
  },
});

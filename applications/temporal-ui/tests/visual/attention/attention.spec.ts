import { expect } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { attentionStub, busyState } from '../../fixtures/attention/stubs.ts';

defineVisualChecks({
  routeId: 'attention',
  path: '/connections/local/namespaces/default',
  fixture: async (page) => {
    await installGatewayStub(page, attentionStub(busyState()));
  },
  ready: async (page) => {
    await expect(page.getByText('5 things need you')).toBeVisible();
    await expect(
      page.getByRole('link', { name: /recent-failures/ }).first(),
    ).toBeVisible();
  },
});

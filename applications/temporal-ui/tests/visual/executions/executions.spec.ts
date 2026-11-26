import { expect } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import {
  baseHandlers,
  orders,
  path,
  searchPages,
} from '../../fixtures/executions/stub-data.ts';

// A dense page of 25 runs, the size Visibility returns for one page of the table.
defineVisualChecks({
  routeId: 'executions',
  path,
  fixture: async (page) => {
    await installGatewayStub(
      page,
      baseHandlers(searchPages([orders(25), orders(25, 26)])),
    );
  },
  ready: async (page) => {
    await expect(
      page.getByRole('table', { name: 'Workflow executions' }),
    ).toBeVisible();
  },
});

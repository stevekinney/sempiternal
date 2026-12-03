import { expect } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import {
  buildMoves,
  chainHandlers,
  chainPath,
  workflowId,
} from '../../fixtures/workflow-chain/stub-data.ts';

defineVisualChecks({
  routeId: 'workflow-chain',
  path: chainPath,
  fixture: async (page) => {
    await installGatewayStub(page, chainHandlers({ runs: buildMoves }));
  },
  ready: async (page) => {
    await expect(
      page.getByRole('heading', { level: 1, name: workflowId }),
    ).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Relations between runs' }),
    ).toBeVisible();
  },
});

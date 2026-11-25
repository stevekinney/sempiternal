import { expect } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import {
  scenario,
  statusHandlers,
} from '../../fixtures/project-status/stubs.ts';

defineVisualChecks({
  routeId: 'project-status',
  path: '/connections/local/namespaces/default/status',
  fixture: async (page) => {
    await installGatewayStub(
      page,
      statusHandlers(
        scenario({
          queueFailures: { lab: 'DEADLINE_EXCEEDED' },
          runFailures: { 'run-2': 'FORBIDDEN', 'run-4': 'NOT_FOUND' },
        }),
      ),
    );
  },
  ready: async (page) => {
    await expect(page.getByText('6 of 9 reads answered')).toBeVisible();
  },
});

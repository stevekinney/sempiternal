import { expect } from '@playwright/test';
import {
  installConnectionsStub,
  tlsFailingDoctor,
} from '../../fixtures/connections/stub.ts';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';

// One failing profile and one healthy one, so the page draws its open report, its skipped checks
// and its table of results in a single frame.
defineVisualChecks({
  routeId: 'connections',
  path: '/connections',
  fixture: async (page) => {
    await installConnectionsStub(page, {
      local: {
        namespaces: ['default', 'orders', 'billing'],
        capability: (operation) =>
          operation.startsWith('workflow.')
            ? 'available'
            : operation.startsWith('batch.')
              ? 'plan-required'
              : operation.startsWith('namespace.')
                ? 'forbidden'
                : 'available',
      },
      staging: { doctor: tlsFailingDoctor, namespaces: 'forbidden' },
    });
  },
  ready: async (page) => {
    await expect(
      page.getByRole('table', { name: 'What this connection can do here' }),
    ).toBeVisible();
    await expect(
      page.getByRole('table', { name: 'Doctor checks for staging' }),
    ).toBeVisible();
    await expect(
      page
        .getByRole('region', { name: 'Recent namespaces' })
        .getByRole('link')
        .first(),
    ).toBeVisible();
  },
});

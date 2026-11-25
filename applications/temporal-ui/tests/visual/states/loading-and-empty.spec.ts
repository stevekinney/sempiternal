import { expect } from '@playwright/test';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { installConnectionsStub } from '../../fixtures/connections/stub.ts';
import {
  capabilityHandler as namespaceCapabilities,
  listHandler,
} from '../../fixtures/namespaces/stub-data.ts';
import { endpointHandlers } from '../../fixtures/nexus-endpoints/endpoints.ts';
import { clusterHandlers } from '../../fixtures/clusters/clusters.ts';
import {
  journalHandlers,
  journalPath,
  seedTabCommands,
} from '../../fixtures/command-journal/journal-stubs.ts';
import { hold } from '../../support/hold.ts';

// The loading and the empty state of every list page, at the two viewports and in both colour
// schemes. Each is measured for overlap and clipped text and its screenshot is kept for the
// design review. A loading page is held in flight and never released, so what is measured is the
// placeholder; an empty page answers with nothing to list.

const never = () => hold().released;
const inFlight = (handlers: StubHandlers, operation: string): StubHandlers => ({
  ...handlers,
  [operation]: async () => {
    await never();
    return { data: {} };
  },
});

defineVisualChecks({
  routeId: 'namespaces-loading',
  path: '/connections/local/namespaces',
  fixture: async (page) => {
    await installGatewayStub(
      page,
      inFlight(
        { ...listHandler(), ...namespaceCapabilities() },
        'namespace.list',
      ),
    );
  },
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'nexus-endpoints-loading',
  path: '/connections/local/nexus-endpoints',
  fixture: async (page) => {
    await installGatewayStub(
      page,
      inFlight(
        { ...namespaceListHandler(['default']), ...endpointHandlers() },
        'nexus-endpoint.list',
      ),
    );
  },
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'clusters-loading',
  path: '/connections/local/clusters',
  fixture: async (page) => {
    await installGatewayStub(
      page,
      inFlight(
        { ...namespaceListHandler(['default']), ...clusterHandlers() },
        'cluster.list',
      ),
    );
  },
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'command-journal-loading',
  path: journalPath,
  fixture: async (page) => {
    await installGatewayStub(page, inFlight(journalHandlers(), 'receipt.list'));
    await seedTabCommands(page);
  },
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'connections-loading',
  path: '/connections',
  fixture: async (page) => {
    const pending = hold().released;
    await installConnectionsStub(page, {
      local: {
        namespaces: ['default', 'orders'],
        hold: {
          'connection.doctor': pending,
          'connection.capabilities': pending,
        },
      },
      staging: {
        namespaces: ['default'],
        hold: { 'connection.doctor': pending },
      },
    });
  },
  ready: async (page) => {
    await expect(
      page.locator('[data-state-gate="loading"]').first(),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'namespaces-empty',
  path: '/connections/local/namespaces',
  fixture: async (page) => {
    await installGatewayStub(page, {
      ...listHandler([]),
      ...namespaceCapabilities(),
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="empty"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'nexus-endpoints-empty',
  path: '/connections/local/nexus-endpoints',
  fixture: async (page) => {
    await installGatewayStub(page, {
      ...namespaceListHandler(['default']),
      ...endpointHandlers([]),
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="empty"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'clusters-empty',
  path: '/connections/local/clusters',
  fixture: async (page) => {
    await installGatewayStub(page, {
      ...namespaceListHandler(['default']),
      ...clusterHandlers([]),
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="empty"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'command-journal-empty',
  path: journalPath,
  fixture: async (page) => {
    await installGatewayStub(page, journalHandlers({ receipts: [] }));
    await seedTabCommands(page, []);
  },
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="empty"]')).toBeVisible();
  },
});

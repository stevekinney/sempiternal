import { expect, test, type Page } from '@playwright/test';
import { installConnectionsStub } from '../../fixtures/connections/stub.ts';
import {
  capabilityHandler as namespaceCapabilities,
  description,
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
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// A page that is still reading shows placeholders in the shape of what is coming, from Cinder's
// Skeleton, and never a bare "Reading ..." line. Each spec holds a read in flight (no sleep, no
// timeout to tune), looks at the page, releases the read, and looks again. No spec here measures the
// placeholder against the loaded page.

/** Wraps a handler so it waits for the release before it answers. */
function held(
  handlers: StubHandlers,
  operation: string,
  released: Promise<void>,
): StubHandlers {
  const answer = handlers[operation];
  if (answer === undefined) throw new Error(`No handler for ${operation}`);
  return {
    ...handlers,
    [operation]: async (input) => {
      await released;
      return answer(input);
    },
  };
}

async function expectPlaceholder(page: Page, noun: string) {
  const gate = page.locator('[data-state-gate="loading"]').first();
  await expect(gate).toBeVisible();
  await expect(gate).toContainText(`Loading ${noun}`);
  // The loading state is placeholders, never a line that says it is reading.
  await expect(page.getByText(/^Reading /)).toHaveCount(0);
  await expect(
    page.getByText(/\bReading (the |Nexus |clusters|namespaces)/),
  ).toHaveCount(0);
  await expect(
    page.getByRole('heading', { level: 1 }),
    'the page keeps its real heading while it loads',
  ).toBeVisible();
}

const threeNamespaces = [
  description('default', { description: 'Created by the local server' }),
  description('orders', {
    retentionDays: 30,
    archiveUri: 'file://archive/orders',
  }),
  description('lab', { retentionDays: 1 }),
];

test('[namespaces] while the list is read it shows a table-shaped placeholder, and the rows replace it', async ({
  page,
}) => {
  const gate = hold();
  await installGatewayStub(
    page,
    held(
      { ...listHandler(threeNamespaces), ...namespaceCapabilities() },
      'namespace.list',
      gate.released,
    ),
  );
  await visit(page, '/connections/local/namespaces');
  await expectPlaceholder(page, 'namespaces');
  // The placeholder has the real column labels, so the page already says what is coming.
  const table = page.getByRole('table', { name: 'Loading namespaces' });
  await expect(table.getByRole('columnheader')).toHaveText([
    'Namespace',
    'State',
    'Keeps runs',
    'Archives to',
    'Description',
    'Actions',
  ]);
  gate.release();
  await expect(
    page.getByRole('table', { name: 'Namespaces on this server' }),
  ).toBeVisible();
});

test('[nexus-endpoints] while the list is read it shows a table-shaped placeholder, and the rows replace it', async ({
  page,
}) => {
  const gate = hold();
  await installGatewayStub(
    page,
    held(
      { ...namespaceListHandler(['default']), ...endpointHandlers() },
      'nexus-endpoint.list',
      gate.released,
    ),
  );
  await visit(page, '/connections/local/nexus-endpoints');
  await expectPlaceholder(page, 'Nexus endpoints');
  gate.release();
  await expect(
    page.getByRole('table', { name: 'Nexus endpoints', exact: true }),
  ).toBeVisible();
});

test('[clusters] while the list is read it shows a table-shaped placeholder, and the rows replace it', async ({
  page,
}) => {
  const gate = hold();
  await installGatewayStub(
    page,
    held(
      { ...namespaceListHandler(['default']), ...clusterHandlers() },
      'cluster.list',
      gate.released,
    ),
  );
  await visit(page, '/connections/local/clusters');
  await expectPlaceholder(page, 'clusters');
  gate.release();
  await expect(
    page.getByRole('table', { name: 'Clusters', exact: true }),
  ).toBeVisible();
});

test('[command-journal] while the receipts are read the timeline is a placeholder, and the entries replace it', async ({
  page,
}) => {
  const gate = hold();
  await installGatewayStub(
    page,
    held(journalHandlers(), 'receipt.list', gate.released),
  );
  await seedTabCommands(page);
  await visit(page, journalPath);
  await expectPlaceholder(page, 'commands');
  gate.release();
  await expect(page.locator('[data-journal-entry]').first()).toBeVisible();
});

test('[connections] a server row says Checking while its reads are in flight, and is one line tall whatever the number of namespaces', async ({
  page,
}) => {
  const doctor = hold();
  const capabilities = hold();
  const names = Array.from({ length: 40 }, (_, index) => `namespace-${index}`);
  await installConnectionsStub(page, {
    local: {
      namespaces: names,
      hold: {
        'connection.doctor': doctor.released,
        'connection.capabilities': capabilities.released,
      },
    },
    staging: {
      namespaces: ['default'],
      hold: { 'connection.doctor': doctor.released },
    },
  });
  await visit(page, '/connections');
  const servers = page.getByRole('table', { name: 'Servers' });
  const rowHeights = async () =>
    servers
      .locator('tbody tr')
      .evaluateAll((rows) =>
        rows.map((row) => row.getBoundingClientRect().height),
      );
  // The doctor has not answered: the server's reads are placeholders.
  await expect(servers.getByText('Checking')).toHaveCount(2);
  doctor.release();
  await expect(servers.getByText('Checking')).toHaveCount(0);
  await expect(
    servers.getByRole('link', { name: '40 namespaces' }),
  ).toBeVisible();
  // Forty namespaces are a count that links, so every row is one line tall, with 40 or with 1.
  const loadedRows = await rowHeights();
  expect(Math.max(...loadedRows) - Math.min(...loadedRows)).toBeLessThanOrEqual(
    1,
  );
  await expect(servers.getByText('namespace-39')).toHaveCount(0);
  capabilities.release();
  await expect(
    page.getByRole('button', { name: /actions are available$/ }),
  ).toBeVisible();
});

test('[connections] Recent namespaces never claims it is empty while it loads, and a host that holds actions back lists them when the capabilities arrive', async ({
  page,
}) => {
  const doctor = hold();
  const capabilities = hold();
  await installConnectionsStub(page, {
    local: {
      namespaces: ['default', 'orders', 'billing'],
      capability: (operation) =>
        operation === 'workflow.reset' || operation === 'batch.start'
          ? 'forbidden'
          : 'available',
      hold: {
        'connection.doctor': doctor.released,
        'connection.capabilities': capabilities.released,
      },
    },
    staging: {
      namespaces: ['default'],
      hold: { 'connection.doctor': doctor.released },
    },
  });
  await visit(page, '/connections');
  const recent = page.getByRole('region', { name: 'Recent namespaces' });
  await expect(recent).toBeVisible();
  // The reads are on their way, so the section is a placeholder and not a false empty sentence.
  await expect(recent.getByText('has not listed a namespace')).toHaveCount(0);
  await expect(
    recent.locator('[aria-busy="true"], .cinder-skeleton'),
  ).not.toHaveCount(0);
  doctor.release();
  await expect(recent.getByRole('link', { name: 'default' })).toBeVisible();
  capabilities.release();
  await expect(
    page.getByRole('table', { name: 'Actions that are not plainly available' }),
  ).toBeVisible();
});

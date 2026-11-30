import { expect, test, type Page } from '@playwright/test';
import { installConnectionsStub } from '../../fixtures/connections/stub.ts';
import {
  capabilityHandler,
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { queueHandlers } from '../../fixtures/task-queue/task-queue.ts';
import { quietSettingsHandlers } from '../../fixtures/namespace-settings/namespace-settings.ts';
import { visit } from '../../support/navigation.ts';

// The navigation shows only the level the person is on, and every row it shows can be opened: it
// never lists a page that needs something not yet chosen, so it has no disabled rows and no reasons.
async function navigationOf(page: Page) {
  // Under 900 px the pages live in a drawer behind the menu button, so the list is read once that
  // drawer is open. At the desktop width the rail is always there.
  const width = page.viewportSize()?.width ?? 1280;
  if (width < 900) await page.getByRole('button', { name: 'Pages' }).click();
  return page.getByRole('navigation', { name: 'Pages' });
}

test.beforeEach(async ({ page }) => {
  await installGatewayStub(page, {
    // Namespace settings is built, so the page reads what it reads, and this stub answers it.
    ...quietSettingsHandlers(),
    ...namespaceListHandler(['default']),
  });
});

test('[shell] inside a namespace the menu lists that namespace pages and a way back up, and nothing else', async ({
  page,
}) => {
  await visit(page, '/connections/local/namespaces/default/settings');
  const navigation = await navigationOf(page);
  await expect(navigation.getByRole('link')).toHaveText([
    'Namespaces in connection local',
    'Attention',
    'Project status',
    'Executions',
    'Schedules',
    'Task queues',
    'Workers',
    'Deployments',
    'Batches',
    'Namespace settings',
  ]);
  await expect(
    navigation.getByRole('link', { name: 'Namespaces in connection local' }),
  ).toHaveAttribute('href', '/connections/local/namespaces');
  await expect(
    navigation.getByRole('link', { name: 'Executions', exact: true }),
  ).toHaveAttribute('href', '/connections/local/namespaces/default/executions');
  await expect(
    navigation.getByRole('link', { name: 'Deployments' }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/deployments',
  );
  await expect(
    navigation.locator('button, [disabled], [aria-disabled="true"]'),
  ).toHaveCount(0);
});

test('[shell] on a connection page the menu lists the connection pages, and the current one is marked', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...namespaceListHandler(['default']),
    'connection.capabilities': capabilityHandler('direct'),
  });
  await visit(page, '/connections/local/namespaces');
  const navigation = await navigationOf(page);
  await expect(navigation.getByRole('link')).toHaveText([
    'Connections',
    'Namespaces',
    'Nexus endpoints',
    'Clusters',
    'Command journal',
  ]);
  await expect(
    navigation.getByRole('link', { name: 'Namespaces' }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(
    navigation.getByRole('link', { name: 'Namespaces' }),
  ).toHaveAttribute('href', '/connections/local/namespaces');
});

test('[shell] before a connection is chosen the menu lists the first profile pages, which the chooser already reads', async ({
  page,
}) => {
  await installConnectionsStub(page, { local: { namespaces: ['default'] } });
  await visit(page, '/connections');
  const navigation = await navigationOf(page);
  await expect(navigation.getByRole('link')).toHaveText([
    'Connections',
    'Namespaces',
    'Nexus endpoints',
    'Clusters',
    'Command journal',
  ]);
  await expect(
    navigation.getByRole('link', { name: 'Connections' }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(
    navigation.getByRole('link', { name: 'Namespaces' }),
  ).toHaveAttribute('href', '/connections/local/namespaces');
});

test('[shell] a page reached from a list keeps that list marked in the menu, and is not a row itself', async ({
  page,
}) => {
  // The task queue page reads its queue, so the stub answers those reads.
  await installGatewayStub(page, {
    ...namespaceListHandler(['default']),
    ...queueHandlers(),
  });
  await visit(
    page,
    '/connections/local/namespaces/default/task-queues/orders/workflow',
  );
  const navigation = await navigationOf(page);
  await expect(
    navigation.getByRole('link', { name: 'Task queues' }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(navigation.getByText('Task queue', { exact: true })).toHaveCount(
    0,
  );
});

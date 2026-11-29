import { expect, test, type Page } from '@playwright/test';
import {
  failure,
  lab1,
  listHandlers,
  now,
  type StubWorker,
} from '../../fixtures/task-queue/task-queue.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';

const path = '/connections/local/namespaces/default/task-queues';
const shell = namespaceListHandler(['default', 'payments']);

async function open(page: Page, handlers: StubHandlers) {
  await page.clock.setFixedTime(new Date(now));
  const stub = await installGatewayStub(page, { ...shell, ...handlers });
  await visit(page, path);
  return stub;
}
const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);
const table = (page: Page) =>
  page.getByRole('table', { name: 'Task queues', exact: true });

test('[task-queues] lists the queues the worker registry names, one row for each queue and task type, stuck first', async ({
  page,
}) => {
  const { requests } = await open(page, listHandlers());
  await expect(
    page.getByRole('heading', { level: 1, name: 'Task queues' }),
  ).toBeVisible();
  await expect(
    page.getByText('A server cannot list every queue.'),
  ).toBeVisible();
  const rows = table(page).getByRole('row');
  // The header row, then billing, which has a backlog and nothing polling it.
  await expect(rows.nth(1)).toContainText('billing');
  await expect(rows.nth(1)).toContainText('Stuck');
  await expect(rows.nth(1)).toContainText('1,240 waiting');
  await expect(rows.nth(1)).toContainText('None');
  await expect(table(page).getByRole('link', { name: 'orders' })).toHaveCount(
    2,
  );
  await expect(rows.filter({ hasText: 'Activity' }).first()).toContainText(
    'Backlog',
  );
  await expect(
    table(page).getByRole('link', { name: 'billing' }).first(),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/task-queues/billing/workflow',
  );
  expect(operations(requests, 'worker.list')).toHaveLength(1);
});

test('[task-queues] a statistic the server did not report says Not reported and is never 0', async ({
  page,
}) => {
  const quiet: StubWorker = { ...lab1, taskQueue: 'quiet', key: 'quiet-1' };
  await open(page, listHandlers([quiet]));
  const row = table(page).getByRole('row').filter({ hasText: 'quiet' }).first();
  await expect(row).toContainText('Not reported');
});

test('[task-queues] a registry with no workers says no queues yet', async ({
  page,
}) => {
  await open(page, listHandlers([]));
  await expect(page.getByText('No task queues yet')).toBeVisible();
});

test('[task-queues] a refused registry renders the reason', async ({
  page,
}) => {
  await open(page, {
    ...listHandlers(),
    'worker.list': () => failure('FORBIDDEN', 'You may not list workers.'),
  });
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
});

test('[task-queues] has no layout problems on the list', async ({ page }) => {
  await open(page, listHandlers());
  await expect(table(page)).toBeVisible();
  await assertNoOverlap(page);
});

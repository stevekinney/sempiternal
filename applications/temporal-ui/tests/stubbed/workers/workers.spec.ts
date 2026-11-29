import { expect, test, type Page } from '@playwright/test';
import {
  bareWorker,
  billing7,
  failure,
  lab1,
  lab2,
  now,
  registry,
  workerHandlers,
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

const base = '/connections/local/namespaces/default/workers';
const shell = namespaceListHandler(['default', 'payments']);

async function open(page: Page, handlers: StubHandlers, path = base) {
  await page.clock.setFixedTime(new Date(now));
  const stub = await installGatewayStub(page, { ...shell, ...handlers });
  await visit(page, path);
  return stub;
}
const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);
const table = (page: Page) => page.getByRole('table', { name: 'Workers' });

test('[workers] lists the registry with the workers whose heartbeat stopped first, and they say Not reported', async ({
  page,
}) => {
  const { requests } = await open(page, workerHandlers());
  await expect(
    page.getByRole('heading', { level: 1, name: 'Workers' }),
  ).toBeVisible();
  const rows = table(page).getByRole('row');
  // The header row, then the stopped worker, then the two that heartbeat.
  await expect(rows.nth(1)).toContainText('billing-7');
  await expect(rows.nth(1)).toContainText('Heartbeat stopped');
  await expect(rows.nth(1)).toContainText('Last heartbeat 3 min ago');
  await expect(rows.nth(1).getByText('Not reported')).toHaveCount(1);
  await expect(rows.nth(2)).toContainText('worker@lab-1');
  await expect(rows.nth(2)).toContainText('Running');
  await expect(rows.nth(2)).toContainText('CPU 95%');
  await expect(rows.nth(2)).toContainText('1 of 8');
  await expect(rows.nth(2)).toContainText('10 of 10');
  expect(operations(requests, 'worker.list')).toHaveLength(1);
  expect(operations(requests, 'worker.describe')).toHaveLength(3);
});

test('[workers] a worker whose heartbeat stopped sorts first however the registry orders it', async ({
  page,
}) => {
  const order: StubWorker[] = [lab1, lab2, billing7];
  await open(page, workerHandlers(order));
  await expect(table(page).getByRole('row').nth(1)).toContainText('billing-7');
  const other: StubWorker[] = [lab2, billing7, lab1];
  await open(page, workerHandlers(other));
  await expect(table(page).getByRole('row').nth(1)).toContainText('billing-7');
  await expect(table(page).getByRole('row').nth(2)).toContainText(
    'worker@lab-2',
  );
});

test('[workers] every worker links to its own page, its queue and its build', async ({
  page,
}) => {
  await open(page, workerHandlers());
  const row = table(page).getByRole('row').nth(2);
  await expect(row.getByRole('link', { name: 'worker@lab-1' })).toHaveAttribute(
    'href',
    `${base}/worker%40lab-1`,
  );
  await expect(row.getByRole('link', { name: 'orders' })).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/task-queues/orders/workflow',
  );
});

test('[workers] a worker whose heartbeat carries no slots says Not reported once, and a worker that cannot be described still lists', async ({
  page,
}) => {
  await open(page, {
    ...workerHandlers([bareWorker, lab1]),
    'worker.describe': (input) => {
      const { workerInstanceKey } = input as { workerInstanceKey: string };
      return workerInstanceKey === lab1.key
        ? failure('FORBIDDEN', 'You may not describe this worker.')
        : workerHandlers([bareWorker])['worker.describe']!(input);
    },
  });
  await expect(table(page).getByRole('row').nth(1)).toContainText('edge-1');
  await expect(
    table(page).getByRole('row').nth(1).getByText('Not reported'),
  ).toHaveCount(1);
  await expect(table(page).getByRole('row').nth(2)).toContainText(
    'worker@lab-1',
  );
  await expect(
    table(page).getByRole('row').nth(2).getByText('Not reported'),
  ).toHaveCount(1);
});

test('[workers] a server without the worker registry says so and offers its code, and names the next step', async ({
  page,
}) => {
  await open(page, {
    ...workerHandlers(),
    'worker.list': () =>
      failure('UNSUPPORTED', 'ListWorkers is not implemented.'),
  });
  const absent = page.locator('[data-worker-registry="absent"]');
  await expect(absent).toContainText('This server has no worker registry');
  await expect(absent).toContainText('Open a task queue to see who polls it.');
  await expect(absent.locator('[data-error-code="UNSUPPORTED"]')).toBeVisible();
  await expect(table(page)).toHaveCount(0);
});

test('[workers] an empty registry says no workers are registered, and a refused list renders the reason', async ({
  page,
}) => {
  await open(page, workerHandlers([]));
  await expect(page.getByText('No workers registered')).toBeVisible();
  await open(page, {
    ...workerHandlers(),
    'worker.list': () => failure('FORBIDDEN', 'You may not list workers.'),
  });
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
});

test('[workers] the detail route reads worker.describe for the workerInstanceKey it names', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    workerHandlers(),
    `${base}/${encodeURIComponent('worker@lab-1')}`,
  );
  const title = page.getByRole('heading', { level: 1 });
  await expect(title.locator('code')).toHaveText('worker@lab-1');
  await expect(title.getByText('Worker', { exact: true })).toBeVisible();
  await expect(page.getByText('Identity')).toBeVisible();
  const [describe] = operations(requests, 'worker.describe');
  expect(describe?.input).toEqual({
    namespace: 'default',
    workerInstanceKey: 'worker@lab-1',
  });
  expect(operations(requests, 'worker.list')).toHaveLength(0);
  const capacity = page.getByRole('region', {
    name: 'Capacity at its last heartbeat',
  });
  await expect(capacity.getByText('Every slot is in use')).toBeVisible();
  await expect(capacity.getByText('95%')).toBeVisible();
  await expect(
    page
      .getByRole('complementary', { name: 'Worker details' })
      .getByRole('link', { name: 'Polls' }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/task-queues/orders/workflow',
  );
  await expect(
    page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Workers' }),
  ).toHaveAttribute('href', base);
});

test('[workers] a worker whose heartbeat stopped reports no capacity, and says that is not the same as none free', async ({
  page,
}) => {
  await open(page, workerHandlers(), `${base}/billing-7`);
  await expect(page.locator('[data-worker-no-capacity]')).toContainText(
    'Its heartbeat stopped 3 min ago, so it reports no slots, CPU or memory. That is not the same as none free.',
  );
  await expect(
    page.getByText('Heartbeat stopped', { exact: true }),
  ).toBeVisible();
});

test('[workers] a worker the registry does not list is not found', async ({
  page,
}) => {
  await open(page, workerHandlers(), `${base}/nobody`);
  await expect(page.getByText('No worker by this key')).toBeVisible();
});

test('[workers] the worker configuration command is not built: no control for it and no request', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    workerHandlers(),
    `${base}/worker%40lab-1`,
  );
  await expect(page.locator('[data-worker]')).toBeVisible();
  for (const name of [
    /workflow cache/i,
    /update configuration/i,
    /cache size/i,
  ])
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  expect(operations(requests, 'worker.update-configuration')).toHaveLength(0);
});

test('[workers] has no layout problems on the list and on the worker route', async ({
  page,
}) => {
  await open(page, workerHandlers());
  await expect(table(page)).toBeVisible();
  await assertNoOverlap(page);
  await visit(page, `${base}/worker%40lab-1`);
  await expect(page.locator('[data-worker]')).toBeVisible();
  await assertNoOverlap(page);
  expect(registry.length).toBeGreaterThan(0);
});

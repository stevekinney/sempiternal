import { expect, test, type Page } from '@playwright/test';
import {
  installGatewayStub,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import {
  attentionStub,
  busyState,
  calmState,
  type AttentionState,
  type StubExecution,
} from '../../fixtures/attention/stubs.ts';

const path = '/connections/local/namespaces/default';

async function open(
  page: Page,
  state: AttentionState,
  overrides: StubHandlers = {},
  at: string = path,
) {
  const stub = await installGatewayStub(page, {
    ...attentionStub(state),
    ...overrides,
  });
  await visit(page, at);
  return stub;
}

const row = (page: Page, name: RegExp) =>
  page
    .getByRole('listitem')
    .filter({ has: page.getByRole('link', { name }) })
    .first();
const rowLink = (page: Page, name: RegExp) =>
  page.getByRole('link', { name }).first();

test('[attention] the failed runs row counts what workflow.count returns', async ({
  page,
}) => {
  await open(page, { ...busyState(), failedLastDay: 4, failedDayBefore: 4 });
  await expect(row(page, /^4 runs\s*Failed\s*in the last day/)).toContainText(
    'The same as the day before',
  );
  await page.unroute('**/temporal/*');
  const other = await open(page, {
    ...busyState(),
    failedLastDay: 31,
    failedDayBefore: 2,
  });
  await expect(row(page, /^31 runs\s*Failed\s*in the last day/)).toContainText(
    'Up from 2 the day before',
  );
  expect(
    other.requests.some((request) => request.operation === 'workflow.count'),
  ).toBe(true);
});

test('[attention] the stuck queues row counts queues with a backlog and no pollers', async ({
  page,
}) => {
  const state = busyState();
  state.queues = [
    { name: 'billing', pollers: 0, backlog: 77, ageSeconds: 120 },
    { name: 'orders', pollers: 3, backlog: 500 },
  ];
  await open(page, state);
  const stuck = row(page, /Task queue billing has a backlog and no pollers/);
  await expect(stuck).toContainText('77 waiting');
  await expect(stuck).toContainText('Oldest 2 min');
  await expect(rowLink(page, /Task queue billing/)).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/task-queues/billing/workflow',
  );
  await expect(page.getByText('Task queue orders')).toHaveCount(0);
});

test('[attention] the failing schedules row needs the last two runs of a schedule to have failed', async ({
  page,
}) => {
  const state = busyState();
  state.schedules = [
    {
      id: 'nightly-reconcile',
      statuses: [2, 3, 3],
      lastActionSecondsAgo: 7200,
    },
    { id: 'one-failure', statuses: [2, 3] },
  ];
  await open(page, state);
  const failing = row(
    page,
    /Schedule nightly-reconcile: its last 2 runs\s*Failed/,
  );
  await expect(failing).toContainText('Failing');
  await expect(rowLink(page, /Schedule nightly-reconcile/)).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/schedules/nightly-reconcile',
  );
  await expect(page.getByText('one-failure')).toHaveCount(0);
});

test('[attention] the ramping deployments row reads the ramp from deployment.list', async ({
  page,
}) => {
  const state = busyState();
  state.ramps = [
    {
      name: 'checkout',
      buildId: '2026.12.01',
      percentage: 40,
      updatedSecondsAgo: 5400,
    },
  ];
  await open(page, state);
  const ramp = row(page, /Deployment checkout is ramping 2026\.12\.01 to 40%/);
  await expect(ramp).toContainText('Waiting on you to promote');
  await expect(ramp).toContainText('1 hr');
});

test('[attention] the running batches row counts the batches batch.list reports as running', async ({
  page,
}) => {
  const state = busyState();
  state.batches = [
    { jobId: 'cancel-old-orders', done: 7, total: 90, startedSecondsAgo: 1500 },
  ];
  await open(page, state);
  const batch = row(page, /Batch cancel-old-orders is\s*Running/);
  await expect(batch).toContainText('7 of 90');
  await expect(batch).toContainText('25 min');
});

test('[attention] the headline counts the rows that exist and each row shows a source and age taken from its response', async ({
  page,
}) => {
  const state = busyState();
  state.batches = [{ jobId: 'one', done: 1, total: 2, startedSecondsAgo: 120 }];
  await open(page, state);
  await expect(page.getByText('5 things need you')).toBeVisible();
  await expect(row(page, /Batch one is/)).toContainText('2 min');
  await expect(row(page, /runs\s*Failed\s*in the last day/)).toContainText(
    'Visibility, just now',
  );
  await page.unroute('**/temporal/*');
  const next = busyState();
  next.batches = [
    { jobId: 'one', done: 1, total: 2, startedSecondsAgo: 7 * 3600 },
  ];
  await open(page, next);
  await expect(row(page, /Batch one is/)).toContainText('7 hr');
});

test('[attention] stale counts carry the Visibility caveat', async ({
  page,
}) => {
  await open(page, busyState());
  await expect(
    page.getByText(
      'Counts come from Visibility, which can lag the server by a few seconds',
    ),
  ).toBeVisible();
});

test('[attention] says Nothing needs you with the scope namespace when every count is zero', async ({
  page,
}) => {
  await open(page, calmState(), {}, '/connections/local/namespaces/orders');
  await expect(
    page.getByRole('heading', { name: 'Nothing needs you in orders' }),
  ).toBeVisible();
  await expect(
    page.getByRole('heading', { level: 1, name: 'orders' }),
  ).toBeVisible();
  await expect(page.getByText('5 things need you')).toHaveCount(0);
});

test('[attention] a source that fails is named and is not counted as zero, and the other rows stay', async ({
  page,
}) => {
  await open(page, busyState(), {
    'deployment.list': () => ({
      error: {
        code: 'UNAVAILABLE',
        message: 'The server is busy.',
        retry: 'safe-to-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await expect(page.getByText('Some counts could not be read')).toBeVisible();
  await expect(page.getByText('Deployments (UNAVAILABLE)')).toBeVisible();
  await expect(row(page, /Batch terminate-stuck-approvals/)).toBeVisible();
  await expect(page.getByText('Nothing needs you')).toHaveCount(0);
});

test('[attention] with a views directory the built-in and saved views list with their windows and link to Executions with the view', async ({
  page,
}) => {
  const state = busyState();
  state.views = [
    { name: 'recent-failures', sinceSeconds: 86_400 },
    { name: 'task-issues' },
    { name: 'failed-orders', sinceSeconds: 604_800 },
  ];
  await open(page, state);
  const views = page.getByRole('region', { name: 'Views behind these' });
  const entry = (name: RegExp) =>
    views
      .getByRole('listitem')
      .filter({ has: page.getByRole('link', { name }) });
  await expect(entry(/recent-failures/)).toContainText(
    'Built in, read-only, the last day',
  );
  await expect(
    views.getByRole('link', { name: /recent-failures/ }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/executions?view=recent-failures',
  );
  await expect(entry(/failed-orders/)).toContainText(
    'Saved here, the last 7 days',
  );
  await expect(
    views.getByRole('link', { name: /failed-orders/ }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/executions?view=failed-orders',
  );
  await expect(
    rowLink(page, /runs\s*Failed\s*in the last day/),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/executions?view=recent-failures',
  );
});

test('[attention] without a views directory the Callout names --views-directory PATH, rows link to the plain query and no example Toggle exists', async ({
  page,
}) => {
  const state = busyState();
  state.views = null;
  await open(page, state);
  await expect(
    page.getByText('Saved views are not configured here'),
  ).toBeVisible();
  await expect(page.getByText('--views-directory PATH')).toBeVisible();
  const failed = rowLink(page, /runs\s*Failed\s*in the last day/);
  const href = (await failed.getAttribute('href')) ?? '';
  expect(href).toContain(
    '/connections/local/namespaces/default/executions?query=',
  );
  expect(decodeURIComponent(href)).toContain('ExecutionStatus = "Failed"');
  await expect(page.getByRole('switch')).toHaveCount(0);
  await expect(page.getByText(/Example/)).toHaveCount(0);
});

const rowsOf = (count: number): StubExecution[] =>
  Array.from({ length: count }, (_, index) => ({
    workflowId: `failed-${index + 1}`,
    type: 'order',
    describe: 'closed',
  }));

async function lookCloser(page: Page) {
  await page
    .getByRole('switch', {
      name: 'Look closer at the runs behind recent-failures',
    })
    .click();
}

test('[attention] enrichment shows at most 20 rows when the view returns 30', async ({
  page,
}) => {
  const state = busyState();
  state.enrichment = rowsOf(30);
  await open(page, state);
  await lookCloser(page);
  const table = page.getByRole('table', {
    name: 'First runs of the view recent-failures, with exact-Run details',
  });
  await expect(table.getByRole('row')).toHaveCount(21);
  await expect(page.getByText('This shows the first 20 of 30.')).toBeVisible();
});

test('[attention] a not authorized run stays a row of the enriched view and the other rows show', async ({
  page,
}) => {
  const state = busyState();
  state.enrichment = [
    ...rowsOf(2),
    { workflowId: 'secret-run', type: 'order', describe: 'FORBIDDEN' },
  ];
  await open(page, state);
  await lookCloser(page);
  const table = page.getByRole('table', {
    name: 'First runs of the view recent-failures, with exact-Run details',
  });
  await expect(table.getByRole('row', { name: /secret-run/ })).toContainText(
    'Not authorized',
  );
  await expect(table.getByRole('row', { name: /failed-1/ })).toContainText(
    'Closed after',
  );
  await expect(table.getByRole('row')).toHaveCount(4);
});

test('[attention] a not found run stays a row of the enriched view and the caption states the first N shown', async ({
  page,
}) => {
  const state = busyState();
  state.enrichment = [
    { workflowId: 'gone-run', type: 'order', describe: 'NOT_FOUND' },
    ...rowsOf(1),
    { workflowId: 'still-open', type: 'order', describe: 'open' },
  ];
  await open(page, state);
  await lookCloser(page);
  const table = page.getByRole('table', {
    name: 'First runs of the view recent-failures, with exact-Run details',
  });
  await expect(table.getByRole('row', { name: /gone-run/ })).toContainText(
    'Not found',
  );
  await expect(table.getByRole('row', { name: /still-open/ })).toContainText(
    'Open, no close time yet',
  );
  await expect(page.getByText('This shows the first 3.')).toBeVisible();
});

test('[attention] has no layout problems on the namespace attention route', async ({
  page,
}) => {
  await open(page, busyState());
  await expect(page.getByText('5 things need you')).toBeVisible();
  await assertNoOverlap(page);
});

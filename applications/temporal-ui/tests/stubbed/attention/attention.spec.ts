import { expect, test, type Page } from '@playwright/test';
import {
  installGatewayStub,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { hold } from '../../support/hold.ts';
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
  const callout = page.locator('.cinder-callout', {
    hasText: 'Some counts could not be read',
  });
  // The failure reads as a sentence first, with the raw code after it as a monospace suffix.
  await expect(callout).toContainText(
    'Deployments: The server is busy. UNAVAILABLE',
  );
  await expect(callout.locator('[data-error-code="UNAVAILABLE"]')).toHaveCSS(
    'font-family',
    /mono/i,
  );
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
  await expect(entry(/recent-failures/)).toContainText('The last day');
  await expect(
    views.getByRole('link', { name: /recent-failures/ }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/executions?view=recent-failures',
  );
  // A built-in view's status is said once in the section's description, not on every row.
  await expect(views.getByText('Built in', { exact: false })).toHaveCount(0);
  await expect(entry(/failed-orders/)).toContainText(
    'Saved here. The last 7 days.',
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
  // The section does not describe views it says are not there.
  const views = page.getByRole('region', { name: 'Views behind these' });
  await expect(views.getByText('Saved Visibility queries')).toHaveCount(0);
  await expect(views.getByText('Built-in views are read-only')).toHaveCount(0);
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
  await expect(
    page.getByText('The first 20 of 30 rows of the view'),
  ).toBeVisible();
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
  await expect(page.getByText('The first 3 rows of the view')).toBeVisible();
});

test('[attention] has no layout problems on the namespace attention route', async ({
  page,
}) => {
  await open(page, busyState());
  await expect(page.getByText('5 things need you')).toBeVisible();
  await assertNoOverlap(page);
});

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

test('[attention] while the counts are read it shows a placeholder in the shape of the rows, never a line of text, and the heading stays', async ({
  page,
}) => {
  const gate = hold();
  await installGatewayStub(
    page,
    held(attentionStub(busyState()), 'workflow.count', gate.released),
  );
  await visit(page, path);
  const loading = page.locator('[data-state-gate="loading"]').first();
  await expect(loading).toBeVisible();
  await expect(loading).toContainText('Loading what needs you');
  await expect(page.getByText(/^Reading /)).toHaveCount(0);
  await expect(
    page.getByRole('heading', { level: 1, name: 'default' }),
  ).toBeVisible();
  await expect(page.getByText('Nothing needs you')).toHaveCount(0);
  // The rows that have answered are held back until the last source answers, so none moves later.
  await expect(page.getByText(/things? needs? you/)).toHaveCount(0);
  const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
  // The description line is reserved until it is read, so the placeholder is where the rows will
  // be: one block for the headline and one for the list, with the loaded page's own heights.
  const blocks = page.locator('[data-state-gate="loading"] .block');
  await expect(blocks).toHaveCount(2);
  const headlineBlock = await blocks.nth(0).boundingBox();
  const listBlock = await blocks.nth(1).boundingBox();
  const gateBox = await loading.boundingBox();
  gate.release();
  await expect(page.getByText('5 things need you')).toBeVisible();
  const after = await page.getByRole('heading', { level: 1 }).boundingBox();
  expect(after?.y, 'nothing above the content moves').toBeCloseTo(
    heading?.y ?? -1,
    0,
  );
  const headline = await page.locator('.cinder-spotlight').boundingBox();
  const list = await page.locator('.cinder-grouped-list').first().boundingBox();
  const loaded = await page.locator('[data-state-gate="loaded"]').boundingBox();
  expect(
    headline?.y,
    'the headline starts where its placeholder did',
  ).toBeCloseTo(headlineBlock?.y ?? -1, 0);
  expect(list?.y, 'the list starts where its placeholder did').toBeCloseTo(
    listBlock?.y ?? -1,
    0,
  );
  expect(loaded?.height, 'the page is as tall as its placeholder').toBeCloseTo(
    gateBox?.height ?? -1,
    0,
  );
});

test('[attention] the calm state is an empty state in the content column with its own action', async ({
  page,
}) => {
  await open(page, calmState(), {}, '/connections/local/namespaces/orders');
  const state = page.locator('[data-state-gate="empty"] .cinder-empty-state');
  await expect(state).toBeVisible();
  const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
  const box = await state.boundingBox();
  const main = await page.locator('main').boundingBox();
  expect(box?.x).toBeCloseTo(heading?.x ?? -1, 0);
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeCloseTo(
    (main?.x ?? 0) + (main?.width ?? 0),
    0,
  );
  const action = state.getByRole('link', { name: 'See every execution' });
  await expect(action).toHaveAttribute(
    'href',
    '/connections/local/namespaces/orders/executions',
  );
  // A calm page asks for nothing, so its one action is quieter than a filled primary.
  await expect(
    page.locator(
      'main .cinder-button[data-cinder-variant="primary"], main .button-variant-primary',
    ),
  ).toHaveCount(0);
});

test('[attention] the identifiers in a row are monospace', async ({ page }) => {
  await open(page, busyState());
  for (const name of [
    'billing',
    'nightly-reconcile',
    'orders',
    '2026.11.20',
    'terminate-stuck-approvals',
  ]) {
    await expect(
      page.locator('main .cinder-grouped-list code', { hasText: name }).first(),
      name,
    ).toHaveCSS('font-family', /mono/i);
  }
});

test('[attention] a view list that cannot be read says so as a sentence with its code, and the rows stay', async ({
  page,
}) => {
  await open(page, busyState(), {
    'view.list': () => ({
      error: {
        code: 'UNAVAILABLE',
        message: 'The views directory is unreadable.',
        retry: 'safe-to-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  const failure = page.locator('[data-read-failure="UNAVAILABLE"]');
  await expect(failure).toContainText(
    'The views directory is unreadable. UNAVAILABLE',
  );
  await expect(
    failure.getByRole('button', { name: 'Read again' }),
  ).toBeVisible();
  await expect(page.getByText('5 things need you')).toBeVisible();
});

test('[attention] a read of the enriched view that is held shows a table placeholder, then the rows', async ({
  page,
}) => {
  const gate = hold();
  await installGatewayStub(
    page,
    held(attentionStub(busyState()), 'view.run', gate.released),
  );
  await visit(page, path);
  await lookCloser(page);
  const loading = page.locator('[data-state-gate="loading"]');
  await expect(loading).toContainText(
    'Loading the runs behind recent-failures',
  );
  await expect(page.getByText(/^Running the view/)).toHaveCount(0);
  gate.release();
  await expect(
    page.getByRole('table', {
      name: 'First runs of the view recent-failures, with exact-Run details',
    }),
  ).toBeVisible();
});

test('[attention] the callout shares the heading start edge and the list end edge', async ({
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
  const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
  const callout = await page
    .locator('.cinder-callout', { hasText: 'Some counts could not be read' })
    .boundingBox();
  const list = await page
    .locator('main .cinder-grouped-list')
    .first()
    .boundingBox();
  expect(callout?.x).toBeCloseTo(heading?.x ?? -1, 0);
  expect((callout?.x ?? 0) + (callout?.width ?? 0)).toBeCloseTo(
    (list?.x ?? 0) + (list?.width ?? 0),
    0,
  );
});

test('[attention] the views section reads in whole sentences, its description holds one line, and a built-in row says its window and its job', async ({
  page,
}) => {
  await open(page, busyState());
  const views = page.getByRole('region', { name: 'Views behind these' });
  await expect(
    views.getByText(
      'Saved Visibility queries. Open one to run it. Built-in views are read-only.',
    ),
  ).toBeVisible();
  // Where there is room for it, the description holds one line. A phone wraps any sentence.
  if ((page.viewportSize()?.width ?? 0) >= 1000) {
    const description = views.locator('.cinder-section__description');
    const lineHeight = await description.evaluate((element) =>
      parseFloat(getComputedStyle(element).lineHeight),
    );
    const height = (await description.boundingBox())?.height ?? 0;
    expect(height, 'the description is one line').toBeLessThan(
      lineHeight * 1.5,
    );
  }
  await expect(views).toContainText('The last day. The first row above.');
  await expect(views).toContainText(
    'No window. Open runs with a task problem the server reports.',
  );
});

test('[attention] the workflow type in the enriched table is monospace, as it is on Project status', async ({
  page,
}) => {
  await open(page, busyState());
  await lookCloser(page);
  const table = page.getByRole('table', {
    name: 'First runs of the view recent-failures, with exact-Run details',
  });
  await expect(table.locator('td code', { hasText: 'retrying' })).toHaveCSS(
    'font-family',
    /mono/i,
  );
});

test('[attention] the views section sits one section gap under the list', async ({
  page,
}) => {
  await open(page, busyState());
  await expect(page.getByText('5 things need you')).toBeVisible();
  const measured = await page.evaluate(() => {
    const container = document.querySelector('main .sections');
    const list = document.querySelector('.cinder-grouped-list');
    if (container === null || list === null)
      throw new Error('The page is missing a part');
    const above = container.previousElementSibling;
    // Cinder's section step, read as the height of a block that token tall.
    const ruler = document.createElement('div');
    ruler.style.cssText =
      'position:absolute;visibility:hidden;block-size:var(--cinder-space-8)';
    document.body.appendChild(ruler);
    const expected = ruler.getBoundingClientRect().height;
    ruler.remove();
    return {
      gap:
        container.getBoundingClientRect().top -
        (above?.getBoundingClientRect().bottom ?? 0),
      expected,
    };
  });
  // The section step is the whole distance: the kit's page layout adds it once, with no gap on top.
  expect(measured.gap).toBeCloseTo(measured.expected, 0);
});

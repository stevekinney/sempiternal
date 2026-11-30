import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  accepted,
  all,
  batchHandlers,
  capabilities,
  describeData,
  finished,
  listEntry,
  listing,
  planHandlers,
  receiptHandlers,
  running,
  withFailures,
  type Held,
  type StubBatch,
} from '../../fixtures/batches/batches.ts';
import {
  attributesHandler,
  orders,
  path as executionsPath,
  searchPages,
  baseHandlers as executionsHandlers,
} from '../../fixtures/executions/stub-data.ts';
import { animationsFinished } from '../../support/animation.ts';
import {
  expectListHeld,
  expectSweepHeld,
  measureListPlaceholder,
  placeholderViewports,
  sweepListPlaceholder,
  sweepWidths,
} from '../../fixtures/shared/list-placeholder.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import { freezeTimers, thawTimers } from '../../support/two-press.ts';

const base = '/connections/local/namespaces/default';
const list = `${base}/batches`;
const detail = (id: string) => `${list}/${id}`;
const shell = namespaceListHandler(['default', 'payments']);

async function open(page: Page, handlers: StubHandlers, path = list) {
  const stub = await installGatewayStub(page, { ...shell, ...handlers });
  await visit(page, path);
  return stub;
}
const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);

/** The two presses of a reviewed apply, with the page's timers held so the arm does not lapse. */
async function apply(page: Page, label: string) {
  await freezeTimers(page);
  await page.getByRole('button', { name: `Apply plan: ${label}` }).click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
}

async function startForm(page: Page): Promise<Locator> {
  await page.getByRole('button', { name: 'Start a batch' }).click();
  const form = page.locator('[data-start-form]');
  await expect(form).toBeVisible();
  return form;
}

test('[batches] lists the batches that batch.list returns, each linking to its own page', async ({
  page,
}) => {
  const { requests } = await open(page, batchHandlers());
  await expect(
    page.getByRole('heading', { level: 1, name: 'Batches' }),
  ).toBeVisible();
  const table = page.getByRole('table', { name: 'Batches', exact: true });
  await expect(
    table.getByRole('link', { name: 'terminate-stuck-approvals' }),
  ).toHaveAttribute('href', detail('terminate-stuck-approvals'));
  // The operation is plain muted text under the name, not a second badge.
  await expect(table.getByText('Terminate', { exact: true })).toBeVisible();
  await expect(table.getByText('Cancel', { exact: true })).toBeVisible();
  expect(operations(requests, 'batch.list')).toHaveLength(1);
  // How far each job has got comes from describing each one.
  await expect(table.getByText('40 of 60 handled')).toBeVisible();
  expect(
    operations(requests, 'batch.describe').map((call) => call.input),
  ).toEqual(
    expect.arrayContaining([
      { namespace: 'default', jobId: 'terminate-stuck-approvals' },
      { namespace: 'default', jobId: 'cancel-stale-subscriptions' },
    ]),
  );
});

test('[batches] a running job has a progress meter and a failed count, and a finished one says how it went and never its state again', async ({
  page,
}) => {
  await open(page, batchHandlers([running, finished, withFailures]));
  const table = page.getByRole('table', { name: 'Batches', exact: true });
  const row = (id: string) => table.getByRole('row').filter({ hasText: id });
  await expect(
    row('terminate-stuck-approvals').getByRole('meter'),
  ).toBeVisible();
  await expect(row('terminate-stuck-approvals')).toContainText('1 failed');
  // The state is said once, by its badge: the progress carries no second word for it.
  for (const [id, state] of [
    ['terminate-stuck-approvals', 'Running'],
    ['cancel-stale-subscriptions', 'Completed'],
    ['terminate-orphans', 'Completed'],
  ] as const)
    expect(
      await row(id).getByText(state, { exact: true }).count(),
      `${id} says ${state} once`,
    ).toBe(1);
  await expect(row('cancel-stale-subscriptions')).toContainText('No failures');
  await expect(row('cancel-stale-subscriptions')).not.toContainText('Finished');
  await expect(row('terminate-orphans')).not.toContainText('Finished');
  // A finished job's failed count is the meter's own words, and not a badge beside them too.
  expect(
    await row('terminate-orphans').getByText('3 failed').count(),
    'a finished job says its failures once',
  ).toBe(1);
});

test('[batches] every progress track in the stacked list is the same length, at 390 and at 1280', async ({
  page,
}) => {
  await open(page, batchHandlers([running, finished, withFailures]));
  const table = page.getByRole('table', { name: 'Batches', exact: true });
  for (const width of [390, 1280]) {
    await page.setViewportSize({ width, height: 900 });
    const tracks = table.locator('.cinder-meter__track');
    await expect(tracks).toHaveCount(3);
    const widths = await tracks.evaluateAll((nodes) =>
      nodes.map((node) => Math.round(node.getBoundingClientRect().width)),
    );
    // A bar's length is what is compared, so no row's track may differ from the next.
    expect(
      new Set(widths).size,
      `tracks at ${width}: ${widths.join(', ')}`,
    ).toBe(1);
  }
});

test('[batches] the list route and the detail route both resolve, and an empty parameter is the list', async ({
  page,
}) => {
  const { requests } = await open(page, batchHandlers());
  await expect(
    page.getByRole('table', { name: 'Batches', exact: true }),
  ).toBeVisible();
  await visit(page, detail('terminate-stuck-approvals'));
  await expect(
    page.getByRole('heading', { level: 1, name: /terminate-stuck-approvals/ }),
  ).toBeVisible();
  // The detail route reads batch.describe for that id.
  expect(
    operations(requests, 'batch.describe').filter(
      (call) =>
        (call.input as { jobId: string }).jobId === 'terminate-stuck-approvals',
    ).length,
  ).toBeGreaterThan(0);
  await visit(page, `${list}/`);
  await expect(
    page.getByRole('table', { name: 'Batches', exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-route-status="unbuilt"]')).toHaveCount(0);
});

test('[batches] an empty list says so and offers to start a batch', async ({
  page,
}) => {
  await open(page, {
    ...batchHandlers(),
    'batch.list': () => ({ data: listing([]) }),
  });
  await expect(page.getByText('No batches yet')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Start a batch' })).toHaveCount(
    1,
  );
});

test('[batches] a refused list renders the not-authorized reason, and a list that stops partway keeps its rows', async ({
  page,
}) => {
  await open(page, {
    ...batchHandlers(),
    'batch.list': () => ({
      error: {
        code: 'FORBIDDEN',
        message: 'No access.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await expect(
    page.getByText('You are not allowed to do this here'),
  ).toBeVisible();
  await open(page, {
    ...batchHandlers(),
    'batch.list': (input) =>
      (input as { cursor?: string }).cursor === undefined
        ? { data: listing([listEntry(running)], 'next') }
        : {
            error: {
              code: 'INVALID_RESPONSE',
              message: 'The cursor did not advance.',
              retry: 'do-not-retry',
              outcome: 'rejected',
            },
          },
  });
  await expect(page.getByText('The batch list stopped partway')).toBeVisible();
  await expect(page.getByText('terminate-stuck-approvals')).toBeVisible();
});

test('[batches] the batch page reads batch.describe and shows its progress, failed count, operation, query, who started it and why', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    batchHandlers(),
    detail('terminate-stuck-approvals'),
  );
  await expect(page.getByText('40 of 60 handled')).toBeVisible();
  await expect(page.getByText('1 failed')).toBeVisible();
  await expect(
    page.getByText('Temporal reports how many runs failed, not which.'),
  ).toBeVisible();
  await expect(page.getByRole('meter')).toBeVisible();
  const facts = page.locator('.cinder-description-list');
  await expect(facts).toContainText('Terminate');
  await expect(facts).toContainText('Whatever the query matches while it runs');
  await expect(facts).toContainText('oncall@host-3');
  await expect(facts).toContainText(
    'Approvals stuck behind the card-processor outage',
  );
  await expect(page.getByText('Started Nov 20, 21:36 UTC.')).toBeVisible();
  // The operation is said once: the Operation fact says it, and the header's line does not open with it.
  await expect(page.getByText('Terminate', { exact: true })).toHaveCount(1);
  await expect(facts.getByText('Terminate', { exact: true })).toHaveCount(1);
  await expect(page.locator('.cinder-page-header')).not.toContainText(
    'Terminate',
  );
  expect(operations(requests, 'batch.describe')[0]?.input).toEqual({
    namespace: 'default',
    jobId: 'terminate-stuck-approvals',
  });
  // The query is a link to Executions, and the failed count is not a link.
  await expect(page.getByRole('link', { name: /Query/ })).toHaveAttribute(
    'href',
    new RegExp(`${base}/executions\\?query=`),
  );
  await expect(page.getByRole('link', { name: /failed/ })).toHaveCount(0);
});

test('[batches] a job whose target Temporal leaves out of the description says so', async ({
  page,
}) => {
  const unreported: StubBatch = {
    ...finished,
    id: 'unreported-target',
    target: { type: 'unreported' },
  };
  await open(page, batchHandlers([unreported]), detail('unreported-target'));
  await expect(page.locator('.cinder-description-list')).toContainText(
    'Not reported by Temporal',
  );
  await expect(page.getByText('Query', { exact: true })).toHaveCount(0);
});

test('[batches] a batch Temporal does not list says so', async ({ page }) => {
  await open(page, batchHandlers(), detail('missing'));
  await expect(page.getByText('No batch by this ID')).toBeVisible();
});

test('[batches] the batch id title is set in monospace and says what it names', async ({
  page,
}) => {
  await open(page, batchHandlers(), detail('terminate-stuck-approvals'));
  const title = page.getByRole('heading', { level: 1 });
  await expect(title.locator('code')).toHaveCount(1);
  const family = await title
    .locator('code')
    .evaluate((element) => getComputedStyle(element).fontFamily);
  expect(family).toMatch(/mono|Menlo|Consolas|Courier/i);
  await expect(title).toContainText('Batch');
});

test('[batches] the form takes an operation, the runs, a reason and a job id, and prepares a plan only from them', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...batchHandlers(),
    ...planHandlers({ apply: accepted }),
  });
  const form = await startForm(page);
  await form.getByLabel('Operation').selectOption('cancel');
  await form
    .locator('#batch-query')
    .fill("WorkflowType = 'order' AND ExecutionStatus = 'Running'");
  await form.locator('#batch-reason').fill('Orders stuck behind the outage');
  await expect(form.locator('#batch-job')).toHaveValue(
    'cancel-orders-stuck-behind-the-outage',
  );
  await form.getByRole('button', { name: 'Prepare plan' }).click();
  await expect(
    page.getByRole('button', { name: 'Apply plan: Start batch' }),
  ).toBeVisible();
  expect(operations(requests, 'plan.prepare')[0]?.input).toEqual({
    request: {
      operation: 'batch.start',
      input: {
        namespace: 'default',
        jobId: 'cancel-orders-stuck-behind-the-outage',
        reason: 'Orders stuck behind the outage',
        target: {
          type: 'query',
          query: "WorkflowType = 'order' AND ExecutionStatus = 'Running'",
        },
        action: 'cancel',
        maxOperationsPerSecond: 10,
      },
    },
    queryMode: 'freeze',
  });
  const review = page.locator('[data-plan-review]');
  await expect(review).toContainText('Request cancellation of 12 runs');
  await expect(review).toContainText('Orders stuck behind the outage');
  await expect(review).toContainText('12 runs, frozen at prepare');
  await expect(review).toContainText('expires');
  await expect(review).toContainText(' UTC');
});

test('[batches] the form offers Terminate, Cancel and Signal, and a batch.start reason is required with the text Required and aria-required', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...batchHandlers(),
    ...planHandlers({ apply: accepted }),
  });
  const form = await startForm(page);
  await expect(form.getByLabel('Operation').locator('option')).toHaveText([
    'Terminate',
    'Cancel',
    'Signal',
  ]);
  const reason = form.locator('#batch-reason');
  await expect(reason).toHaveAttribute('aria-required', 'true');
  // The text belongs to the Reason field itself: its own description, which the input points at.
  const describedBy = await reason.getAttribute('aria-describedby');
  expect(describedBy).toBeTruthy();
  await expect(
    page.locator(
      (describedBy ?? '')
        .split(' ')
        .map((id) => `[id="${id}"]`)
        .join(', '),
    ),
  ).toContainText('Required. Recorded with the batch in Temporal.');
  await form.locator('#batch-query').fill("ExecutionStatus = 'Running'");
  const prepare = form.getByRole('button', { name: 'Prepare plan' });
  // Nothing is sent until a reason is entered.
  await expect(prepare).toBeDisabled();
  await expect(form).toContainText('Temporal needs a reason to start a batch.');
  expect(operations(requests, 'plan.prepare')).toHaveLength(0);
  await reason.fill('   ');
  await expect(prepare).toBeDisabled();
  await reason.fill('Cleaning up');
  await expect(prepare).toBeEnabled();
});

test('[batches] a Signal batch asks for the signal name, and the batch.start plan body carries it', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...batchHandlers(),
    ...planHandlers({ apply: accepted }),
  });
  const form = await startForm(page);
  await expect(form.locator('#batch-signal')).toHaveCount(0);
  await form.getByLabel('Operation').selectOption('signal');
  const name = form.locator('#batch-signal');
  await expect(name).toHaveAttribute('aria-required', 'true');
  await form.locator('#batch-query').fill("ExecutionStatus = 'Running'");
  await form.locator('#batch-reason').fill('Reprice the open orders');
  const prepare = form.getByRole('button', { name: 'Prepare plan' });
  // Nothing is sent until the signal has a name.
  await expect(prepare).toBeDisabled();
  await expect(form).toContainText('Name the signal the batch sends.');
  expect(operations(requests, 'plan.prepare')).toHaveLength(0);
  await name.fill('   ');
  await expect(prepare).toBeDisabled();
  await name.fill('reprice');
  await expect(prepare).toBeEnabled();
  await prepare.click();
  await expect.poll(() => operations(requests, 'plan.prepare')).toHaveLength(1);
  expect(operations(requests, 'plan.prepare')[0]?.input).toEqual({
    request: {
      operation: 'batch.start',
      input: {
        namespace: 'default',
        jobId: 'signal-reprice-the-open-orders',
        reason: 'Reprice the open orders',
        target: { type: 'query', query: "ExecutionStatus = 'Running'" },
        action: 'signal',
        signal: { name: 'reprice' },
        maxOperationsPerSecond: 10,
      },
    },
    queryMode: 'freeze',
  });
  const review = page.locator('[data-plan-review]');
  await expect(review).toContainText('Signal');
  await expect(review).toContainText('reprice');
  await expect(review).toContainText('Sends the signal to each selected run.');
});

test('[batches] a batch that terminates takes the danger face, and one that cancels the primary face', async ({
  page,
}) => {
  await open(page, {
    ...batchHandlers(),
    ...planHandlers({ apply: accepted }),
  });
  const form = await startForm(page);
  await form.locator('#batch-query').fill("ExecutionStatus = 'Running'");
  await form.locator('#batch-reason').fill('Cleaning up');
  await form.getByRole('button', { name: 'Prepare plan' }).click();
  const apply = page.getByRole('button', { name: 'Apply plan: Start batch' });
  await expect(apply).toBeVisible();
  // Cinder names the face in the button's class: `button-variant-danger` and `button-variant-primary`.
  const face = (button: Locator) =>
    button.evaluate(
      (element) => /button-variant-([a-z-]+)/.exec(element.className)?.[1],
    );
  expect(await face(apply)).toBe('danger');
  await page.getByRole('button', { name: 'Close review' }).click();
  await form.getByLabel('Operation').selectOption('cancel');
  await form.getByRole('button', { name: 'Prepare plan' }).click();
  await expect(apply).toBeVisible();
  expect(await face(apply)).toBe('primary');
});

test('[batches] a query too large to freeze says so and offers to review it live instead, with nothing prepared', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...batchHandlers(),
    ...planHandlers({ apply: accepted, frozen: 'too-large' }),
  });
  const form = await startForm(page);
  await form.locator('#batch-query').fill("WorkflowType = 'order'");
  await form.locator('#batch-reason').fill('Cleaning up');
  await form.getByRole('button', { name: 'Prepare plan' }).click();
  const failure = form.locator('[data-prepare-failure="too-large"]');
  await expect(failure).toContainText(
    'The query matches more runs than a frozen list can hold',
  );
  await expect(failure).toContainText('Nothing was prepared.');
  await expect(
    page.getByRole('button', { name: 'Apply plan: Start batch' }),
  ).toHaveCount(0);
  await failure.getByRole('button', { name: 'Review it live instead' }).click();
  // The live review names no runs, and says a live query is not a list.
  const review = page.locator('[data-plan-review]');
  await expect(review).toContainText('A live query is not a list of runs');
  await expect(review).toContainText('Terminate the runs the query matches');
  const prepared = operations(requests, 'plan.prepare');
  expect(
    prepared.map((call) => (call.input as { queryMode: string }).queryMode),
  ).toEqual(['freeze', 'live']);
});

test('[batches] a frozen query that selects no runs says so and prepares nothing', async ({
  page,
}) => {
  await open(page, {
    ...batchHandlers(),
    ...planHandlers({ apply: accepted, frozen: 0 }),
  });
  const form = await startForm(page);
  await form.locator('#batch-query').fill("WorkflowType = 'nothing'");
  await form.locator('#batch-reason').fill('Cleaning up');
  await form.getByRole('button', { name: 'Prepare plan' }).click();
  const failure = form.locator('[data-prepare-failure="none"]');
  await expect(failure).toContainText('The query selected no runs');
  await expect(failure).toContainText('there is nothing to apply');
  await expect(
    page.getByRole('button', { name: 'Apply plan: Start batch' }),
  ).toHaveCount(0);
});

test('[batches] a live query warns that it is not a list of runs and carries the live mode to the plan request', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...batchHandlers(),
    ...planHandlers({ apply: accepted }),
  });
  const form = await startForm(page);
  await form.locator('#batch-query').fill("WorkflowType = 'order'");
  await form.locator('#batch-reason').fill('Cleaning up');
  await form.getByRole('radio', { name: /Evaluate live/ }).check();
  await form.getByRole('button', { name: 'Prepare plan' }).click();
  await expect(page.locator('[data-plan-review]')).toContainText(
    'A live query is not a list of runs',
  );
  const prepared = operations(requests, 'plan.prepare')[0]?.input as
    { queryMode: string } | undefined;
  expect(prepared?.queryMode).toBe('live');
});

test('[batches] runs selected in Executions arrive through the URL, carry into the form and the batch.start plan request', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    { ...batchHandlers(), ...planHandlers({ apply: accepted, frozen: 3 }) },
    `${list}?from=executions&count=3&workflowId=orders%2F2026%2F11&workflowId=100%25%20sure&workflowId=order-4`,
  );
  const form = page.locator('[data-start-form]');
  await expect(form).toBeVisible();
  await expect(form.locator('[data-selected-count]')).toContainText(
    '3 runs selected in Executions.',
  );
  await expect(form.locator('#batch-query')).toHaveCount(0);
  await form.locator('#batch-reason').fill('Selected by hand');
  await form.getByRole('button', { name: 'Prepare plan' }).click();
  await expect(
    page.getByRole('button', { name: 'Apply plan: Start batch' }),
  ).toBeVisible();
  const prepared = operations(requests, 'plan.prepare')[0]?.input as {
    request: { input: { target: { type: string; query: string } } };
    queryMode: string;
  };
  expect(prepared.queryMode).toBe('freeze');
  expect(prepared.request.input.target.type).toBe('query');
  // The ids travel exactly as they were selected, including `/`, `%` and a space.
  expect(prepared.request.input.target.query).toBe(
    "WorkflowId IN ('orders/2026/11', '100% sure', 'order-4') AND ExecutionStatus = 'Running'",
  );
  const review = page.locator('[data-plan-review]');
  await expect(review).toContainText('3 runs, frozen at prepare');
  await review.getByText('Review the 3 runs').click();
  await expect(
    review.locator('code', { hasText: 'order-ord-041' }),
  ).toBeVisible();
});

test('[batches] applying a reviewed start sends the reviewed digest and the list is read again', async ({
  page,
}) => {
  let started = false;
  const { requests } = await open(page, {
    ...batchHandlers(),
    'batch.list': () => ({
      data: listing((started ? all : [finished]).map(listEntry)),
    }),
    ...planHandlers({
      apply: () => {
        started = true;
        return accepted();
      },
    }),
  });
  const form = await startForm(page);
  await form.locator('#batch-query').fill("WorkflowType = 'order'");
  await form.locator('#batch-reason').fill('Cleaning up');
  await form.getByRole('button', { name: 'Prepare plan' }).click();
  await apply(page, 'Start batch');
  await expect(
    page.getByText('This is what Temporal shows now.'),
  ).toBeVisible();
  const sent = operations(requests, 'plan.apply')[0]?.input as {
    confirm: string;
    plan: { digest: string };
  };
  expect(sent.confirm).toBe(sent.plan.digest);
  await page.getByRole('button', { name: 'Close' }).last().click();
  await expect(
    page
      .getByRole('table', { name: 'Batches', exact: true })
      .getByRole('link', { name: 'terminate-stuck-approvals' }),
  ).toBeVisible();
  expect(operations(requests, 'batch.list').length).toBeGreaterThan(1);
});

test('[batches] changing the form after a plan was prepared drops that plan', async ({
  page,
}) => {
  await open(page, {
    ...batchHandlers(),
    ...planHandlers({ apply: accepted }),
  });
  const form = await startForm(page);
  await form.locator('#batch-query').fill("WorkflowType = 'order'");
  await form.locator('#batch-reason').fill('Cleaning up');
  await form.getByRole('button', { name: 'Prepare plan' }).click();
  const applyButton = page.getByRole('button', {
    name: 'Apply plan: Start batch',
  });
  await expect(applyButton).toBeVisible();
  // Below 1100px the review is a modal sheet over the form, so the form is edited once it is closed.
  if ((page.viewportSize()?.width ?? 1280) < 1100)
    await page.getByRole('button', { name: 'Close review' }).click();
  await form.locator('#batch-reason').fill('Cleaning up again');
  await expect(applyButton).toHaveCount(0);
  await expect(
    form.getByRole('button', { name: 'Prepare plan' }),
  ).toBeVisible();
});

test('[batches] the query box is monospace and Add filter writes a clause onto the query', async ({
  page,
}) => {
  await open(page, batchHandlers());
  const form = await startForm(page);
  const query = form.locator('#batch-query');
  const family = await query.evaluate(
    (element) => getComputedStyle(element).fontFamily,
  );
  expect(family).toMatch(/mono|Menlo|Consolas|Courier/i);
  await form.getByRole('button', { name: 'Add filter' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a filter' });
  await expect(dialog).toBeVisible();
  await animationsFinished(dialog);
  await dialog
    .getByRole('combobox', { name: 'Attribute' })
    .fill('WorkflowType');
  await page.getByRole('option', { name: /^WorkflowType\b/ }).click();
  await dialog.getByLabel('Value').first().fill('order');
  await dialog.getByRole('button', { name: 'Add filter', exact: true }).click();
  await expect(query).toHaveValue("WorkflowType = 'order'");
  // A second clause joins with AND.
  await form.getByRole('button', { name: 'Add filter' }).click();
  await animationsFinished(dialog);
  await dialog.getByRole('combobox', { name: 'Attribute' }).fill('CustomerId');
  await page.getByRole('option', { name: /^CustomerId\b/ }).click();
  await dialog.getByLabel('Value').first().fill('c-1');
  await dialog.getByRole('button', { name: 'Add filter', exact: true }).click();
  await expect(query).toHaveValue(
    "WorkflowType = 'order' AND CustomerId = 'c-1'",
  );
});

test("[batches] the Add filter panel is the Executions page's own, with the same markup and behaviour", async ({
  page,
}) => {
  const normalized = (html: string) =>
    html
      .replace(/(?:batch-filter-[a-z0-9]+|add-filter)/g, 'prefix')
      .replace(/\s+/g, ' ');
  // The Batches page.
  await open(page, batchHandlers());
  const form = await startForm(page);
  await form.getByRole('button', { name: 'Add filter' }).click();
  const batchDialog = page.getByRole('dialog', { name: 'Add a filter' });
  await expect(batchDialog).toBeVisible();
  await animationsFinished(batchDialog);
  const batchPanel = normalized(await batchDialog.innerHTML());
  // The panel is the Add filter flow: the attribute first, then a footer of two buttons.
  await expect(
    batchDialog.getByRole('combobox', { name: 'Attribute' }),
  ).toBeVisible();
  await expect(
    batchDialog.getByRole('button', { name: 'Add filter', exact: true }),
  ).toBeVisible();
  // A phone's Executions page offers the same flow through its own filter sheet, so the markup is
  // compared with the Executions panel where that page opens the panel itself, from 640px.
  if ((page.viewportSize()?.width ?? 1280) < 640) {
    // Named in the report of the run, not silent: below 640px Executions offers the flow in its own
    // filter sheet (a different container), so only the flow above is asserted on a phone. The
    // desktop project holds the markup comparison.
    test.info().annotations.push({
      type: 'departure',
      description:
        'batches-add-filter-markup-is-compared-from-640px: a phone asserts the flow, the desktop project the markup',
    });
    return;
  }
  await open(
    page,
    executionsHandlers({
      ...searchPages([orders(2)]),
      ...attributesHandler(),
    }),
    executionsPath,
  );
  await page.getByRole('button', { name: 'Add filter' }).first().click();
  const executionsDialog = page.getByRole('dialog', { name: 'Add a filter' });
  await expect(executionsDialog).toBeVisible();
  await animationsFinished(executionsDialog);
  const executionsPanel = normalized(await executionsDialog.innerHTML());
  // Same component, same markup, set aside the ids and the generated attributes that differ by page.
  const skeleton = (html: string) =>
    html
      .replace(/<!--.*?-->/g, '')
      .replace(
        / (?:id|for|aria-labelledby|aria-describedby|aria-controls)="[^"]*"/g,
        '',
      )
      .replace(/ style="[^"]*"/g, '')
      .replace(/ data-cinder-[a-z-]+="[^"]*"/g, '');
  expect(skeleton(batchPanel)).toBe(skeleton(executionsPanel));
});

test('[batches] a stop that Temporal accepted but has not applied reads Stopping, on the page and in the list', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    {
      ...batchHandlers(),
      ...planHandlers({ apply: accepted }),
    },
    detail('terminate-stuck-approvals'),
  );
  await page
    .getByRole('button', { name: 'Review stopping terminate-stuck-approvals' })
    .click();
  const review = page.locator('[data-plan-review]');
  await expect(review).toContainText('Stop batch');
  await expect(review).toContainText('40 of 60, 1 failed');
  await expect(review).toContainText('Not yet handled');
  expect(operations(requests, 'plan.prepare')[0]?.input).toEqual({
    request: {
      operation: 'batch.stop',
      input: {
        namespace: 'default',
        jobId: 'terminate-stuck-approvals',
        reason: expect.any(String),
      },
    },
  });
  await apply(page, 'Stop batch');
  await expect(
    review.getByText(
      'Temporal still reports terminate-stuck-approvals as running',
    ),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).last().click();
  await expect(page.locator('[data-batch-stopping]')).toContainText(
    'Asked to stop.',
  );
  await expect(page.locator('[data-batch-stopping]')).toContainText(
    'Temporal still reports the job as running, so it has not taken effect yet.',
  );
  await expect(
    page.getByRole('button', { name: /Review stopping/ }),
  ).toHaveCount(0);
  // The list says the same.
  await page.getByRole('link', { name: 'Batches' }).first().click();
  await expect(
    page
      .getByRole('table', { name: 'Batches', exact: true })
      .getByText('Stopping')
      .first(),
  ).toBeVisible();
});

test('[batches] a job that finished first refuses the stop and says why', async ({
  page,
}) => {
  await open(
    page,
    {
      ...batchHandlers(),
      ...planHandlers({
        apply: () => ({
          error: {
            code: 'CONFLICT',
            message: 'The reviewed batch job must be running.',
            retry: 'do-not-retry',
            outcome: 'not-dispatched',
          },
        }),
      }),
    },
    detail('terminate-stuck-approvals'),
  );
  await page
    .getByRole('button', { name: 'Review stopping terminate-stuck-approvals' })
    .click();
  await apply(page, 'Stop batch');
  await expect(
    page.getByText('The reviewed batch job must be running.'),
  ).toBeVisible();
});

test('[batches] a finished job offers no Stop', async ({ page }) => {
  await open(page, batchHandlers(), detail('cancel-stale-subscriptions'));
  await expect(page.getByText('1,204 of 1,204 handled')).toBeVisible();
  await expect(page.getByRole('button', { name: /Stop|stopping/ })).toHaveCount(
    0,
  );
});

for (const held of ['none-found', 'accepted'] as Held[]) {
  test(`[batches] the write receipt on the batch page sits under the facts, and says what the host holds (${held})`, async ({
    page,
  }) => {
    await open(
      page,
      { ...batchHandlers(), ...receiptHandlers(held) },
      detail('terminate-stuck-approvals'),
    );
    const receipt = page.locator('[data-write-receipt]');
    await expect(receipt).toBeVisible();
    const facts = await page.locator('.cinder-description-list').boundingBox();
    const under = await receipt.boundingBox();
    // Under the facts, in the same column, or the rail has a heading that says what it holds.
    expect(under?.y ?? 0).toBeGreaterThanOrEqual(
      (facts?.y ?? 0) + (facts?.height ?? 0) - 1,
    );
    await receipt.getByText('Write receipt').click();
    await expect(receipt.locator('[data-batch-receipt]')).toContainText(
      held === 'none-found'
        ? 'No receipt is held for terminate-stuck-approvals.'
        : 'The host holds a receipt for the stop of terminate-stuck-approvals.',
    );
  });
}

test('[batches] a host with no receipt store says it keeps no write receipts', async ({
  page,
}) => {
  await open(
    page,
    { ...batchHandlers(), ...receiptHandlers('not-configured') },
    detail('terminate-stuck-approvals'),
  );
  await page.locator('[data-write-receipt]').getByText('Write receipt').click();
  await expect(page.locator('[data-batch-receipt]')).toContainText(
    'This host keeps no write receipts, so nothing local stops a repeated request.',
  );
  await expect(page.locator('[data-batch-receipt]')).toContainText(
    '--receipt-directory',
  );
});

test('[batches] a repeated write is refused until it is reconciled, with working inspect and reconcile buttons', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    {
      ...batchHandlers(),
      ...planHandlers({ apply: accepted }),
      ...receiptHandlers('accepted'),
    },
    detail('terminate-stuck-approvals'),
  );
  await page
    .getByRole('button', { name: 'Review stopping terminate-stuck-approvals' })
    .click();
  const receipt = page
    .locator('[data-plan-review] [data-batch-receipt]')
    .first();
  await expect(receipt).toContainText(
    'A receipt for this write already exists',
  );
  await expect(receipt).toContainText(
    'The host refuses to send it again until you reconcile.',
  );
  await receipt
    .getByRole('button', { name: 'Inspect the local receipt' })
    .click();
  await expect(receipt).toContainText('Accepted');
  await expect(receipt).toContainText('the host’s own record, not Temporal’s');
  await receipt
    .getByRole('button', { name: 'Check what Temporal shows' })
    .click();
  await expect(receipt).toContainText(
    'Temporal shows batch terminate-stuck-approvals running, 40 of 60 handled and 1 failed.',
  );
  await expect(receipt).toContainText(
    'This does not prove that this request caused it.',
  );
  expect(operations(requests, 'receipt.inspect-write').at(-1)?.input).toEqual({
    receipt: {
      operation: 'batch.stop',
      namespace: 'default',
      jobId: 'terminate-stuck-approvals',
    },
  });
  expect(operations(requests, 'receipt.reconcile')).toHaveLength(1);
  // Neither read sent the write again.
  expect(operations(requests, 'plan.apply')).toHaveLength(0);
});

test('[batches] a repeated start request that the receipt store refuses says the outcome is not known and does not send it again', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...batchHandlers(),
    ...receiptHandlers('prepared' as Held),
    ...planHandlers({
      apply: () => ({
        error: {
          code: 'UNKNOWN_OUTCOME',
          message: 'A receipt for this write already exists.',
          retry: 'do-not-retry',
          outcome: 'unknown',
        },
      }),
    }),
    'receipt.reconcile': () => ({
      data: { state: 'unresolved', reason: 'not-found' },
    }),
  });
  const form = await startForm(page);
  await form.locator('#batch-query').fill("WorkflowType = 'order'");
  await form.locator('#batch-reason').fill('Cleaning up');
  await form.getByRole('button', { name: 'Prepare plan' }).click();
  await expect(
    page.locator('[data-plan-review] [data-batch-receipt]').first(),
  ).toContainText('A receipt for this write already exists');
  await apply(page, 'Start batch');
  await expect(
    page.getByText('The outcome of this request is not known'),
  ).toBeVisible();
  expect(operations(requests, 'plan.apply')).toHaveLength(1);
  await page
    .locator('[data-plan-review] [data-batch-receipt]')
    .first()
    .getByRole('button', { name: 'Check what Temporal shows' })
    .click();
  await expect(
    page.locator('[data-plan-review] [data-batch-receipt]').first(),
  ).toContainText('Temporal shows no batch');
  expect(operations(requests, 'plan.apply')).toHaveLength(1);
});

test('[batches] on a plan-required host nothing is said about the plan, and no review offers a direct path', async ({
  page,
}) => {
  await open(page, {
    ...batchHandlers(),
    'connection.capabilities': capabilities({
      dispatch: 'review-plan-required',
    }),
    ...planHandlers({ apply: accepted }),
  });
  const form = await startForm(page);
  await expect(page.getByText(/reviewed plan/i)).toHaveCount(0);
  await expect(page.getByText('Nothing here is held back')).toHaveCount(0);
  await form.locator('#batch-query').fill("WorkflowType = 'order'");
  await form.locator('#batch-reason').fill('Cleaning up');
  await form.getByRole('button', { name: 'Prepare plan' }).click();
  await expect(
    page.getByRole('button', { name: 'Apply plan: Start batch' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Run it directly' }),
  ).toHaveCount(0);
});

test('[batches] a host that refuses starting a batch holds the opener back and says why', async ({
  page,
}) => {
  await open(page, {
    ...batchHandlers(),
    'connection.capabilities': capabilities({ authorization: 'forbidden' }),
  });
  await expect(
    page.getByText('You are not allowed to do this here'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Start a batch' }),
  ).toBeDisabled();
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`[batches] the fact rows of the batch page start on the heading's edge at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await open(page, batchHandlers(), detail('terminate-stuck-approvals'));
    await expect(page.locator('.cinder-description-list')).toBeVisible();
    const edges = await page.evaluate(() => {
      const textEdge = (element: Element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().left;
      };
      return {
        column:
          document.querySelector('h1')?.getBoundingClientRect().left ?? NaN,
        terms: [
          ...document.querySelectorAll(
            '.cinder-description-list .cinder-description-list__row dt',
          ),
        ].map(textEdge),
      };
    });
    expect(edges.terms.length).toBeGreaterThan(3);
    for (const left of edges.terms)
      expect(Math.abs(left - edges.column)).toBeLessThanOrEqual(1);
  });
}

test('[batches] the batch page breaks a long query only at its spaces, never inside a token, at 390', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const long: StubBatch = {
    ...running,
    id: 'long-query',
    target: {
      type: 'query',
      query:
        "WorkflowType = 'order' AND ExecutionStatus = 'Running' AND StartTime < '2026-11-19T00:00:00Z' AND CustomerId IN ('customer-0001', 'customer-0002', 'customer-0003')",
    },
  };
  await open(page, batchHandlers([long]), detail('long-query'));
  const query = page.locator('code.query');
  await expect(query).toBeVisible();
  const split = await query.evaluate((element) => {
    const broken: string[] = [];
    const words = [...element.querySelectorAll('.word')];
    for (const word of words) {
      const range = document.createRange();
      range.selectNodeContents(word);
      // One line for each distinct top a word is drawn at: a word on two lines was broken inside.
      const lines = new Set(
        [...range.getClientRects()].map((rect) => Math.round(rect.top)),
      );
      if (lines.size > 1) broken.push(word.textContent ?? '');
    }
    return { words: words.length, broken };
  });
  expect(split.words).toBeGreaterThan(10);
  expect(split.broken).toEqual([]);
  const rows = await query.evaluate(
    (element) => new Set([...element.getClientRects()].map((r) => r.top)).size,
  );
  expect(rows).toBeGreaterThan(1);
});

/**
 * The placeholder holds the title block and the first block exactly, and the state block within 3%.
 * The gate (the whole body) holds to 3% too, unless `gateDiffers` names why its height depends on
 * the read.
 */
async function holdsThePlaceholder(
  page: Page,
  batch: StubBatch,
  gateDiffers: boolean,
) {
  for (const viewport of placeholderViewports) {
    await page.setViewportSize(viewport);
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => (release = resolve));
    await installGatewayStub(page, {
      ...shell,
      ...batchHandlers(),
      'batch.describe': async () => {
        await held;
        return { data: describeData(batch) };
      },
    });
    await visit(page, detail(batch.id));
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
    const measure = () =>
      page.evaluate(() => {
        const box = (element: Element | null | undefined) => {
          const rect = element?.getBoundingClientRect();
          return rect === undefined
            ? { top: NaN, height: NaN }
            : { top: rect.top + scrollY, height: rect.height };
        };
        const gate = document.querySelector('[data-state-gate]');
        const root = gate?.querySelector(':scope > .custom > .holder') ?? gate;
        const [state, detailBlock] = [...(root?.children ?? [])].filter(
          (child) => !child.classList.contains('cinder-sr-only'),
        );
        return {
          title: box(document.querySelector('.cinder-page-header')),
          gate: box(gate),
          state: box(state),
          detail: box(detailBlock),
        };
      });
    const loading = await measure();
    release();
    await expect(page.locator('[data-batch-progress]')).toBeVisible();
    const loaded = await measure();
    expect(
      Math.abs(loading.title.height - loaded.title.height),
      `${viewport.width}: the title block`,
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(loading.state.top - loaded.state.top),
      `${viewport.width}: the first block`,
    ).toBeLessThanOrEqual(2);
    for (const key of gateDiffers
      ? (['state'] as const)
      : (['state', 'gate'] as const))
      expect(
        Math.abs(1 - loading[key].height / loaded[key].height),
        `${viewport.width}: the ${key} is ${loading[key].height}px loading and ${loaded[key].height}px loaded`,
      ).toBeLessThanOrEqual(0.03);
  }
}

test('[batches] the loading placeholder holds the header and each section where the loaded page puts them', async ({
  page,
}) => {
  await holdsThePlaceholder(page, running, false);
});

// The named exception: a batch whose target Temporal does not report has no Query row, so the
// loaded content is shorter than the placeholder, which draws the commonest page (a batch with a
// query). The title block, the first block and the state block still hold.
test('[batches] a batch with no query holds the title block and the state block, and its content height is the named exception', async ({
  page,
}) => {
  await holdsThePlaceholder(
    page,
    { ...running, id: 'no-query', target: { type: 'unreported' } },
    true,
  );
});

// The list's placeholder draws the two rows the stubbed list has (`all`): a list of another size is
// the named exception for the content height, since the placeholder cannot know how many batches are
// coming. A batch's progress arrives with the description of each job, so the loaded list is read
// once every row has its meter.
for (const viewport of placeholderViewports) {
  test(`[batches] the list placeholder holds the header labels and the rows where the loaded list puts them at ${viewport.width}`, async ({
    page,
  }) => {
    expectListHeld(
      await measureListPlaceholder(page, {
        path: list,
        held: 'batch.list',
        handlers: { ...shell, ...batchHandlers() },
        viewport,
        loaded: async (page) => {
          const table = page.getByRole('table', {
            name: 'Batches',
            exact: true,
          });
          await expect(table).toBeVisible();
          await expect(table.getByRole('meter')).toHaveCount(2);
        },
      }),
    );
  });
}

// The widths in between: both fill columns share what the content columns leave in proportion, so
// every column moves with the container, and the list holds at every 20px of screen from 360 to 1400.
test('[batches] the list placeholder holds the header labels, the rows and the list height at every 20px from 360 to 1400', async ({
  page,
}) => {
  expectSweepHeld(
    await sweepListPlaceholder(page, {
      path: list,
      held: 'batch.list',
      handlers: { ...shell, ...batchHandlers() },
      widths: sweepWidths,
      loaded: async (page) => {
        const table = page.getByRole('table', { name: 'Batches', exact: true });
        await expect(table).toBeVisible();
        await expect(table.getByRole('meter')).toHaveCount(2);
      },
    }),
  );
});

test('[batches] has no layout problems on the list and on the batch route', async ({
  page,
}) => {
  await open(page, batchHandlers());
  await expect(page.getByText('40 of 60 handled')).toBeVisible();
  await assertNoOverlap(page);
  await visit(page, detail('terminate-stuck-approvals'));
  await expect(page.locator('[data-batch-progress]')).toBeVisible();
  await assertNoOverlap(page);
});

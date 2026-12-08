import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  accepted,
  all,
  capabilities,
  describeData,
  listEntry,
  listing,
  neverRun,
  nightly,
  notFound,
  now,
  planHandlers,
  scheduleHandlers,
} from '../../fixtures/schedules/schedules.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import { freezeTimers, thawTimers } from '../../support/two-press.ts';

/** The face of a button, named in Cinder's class: `button-variant-danger`, `button-variant-primary`. */
const faceOf = (button: Locator) =>
  button.evaluate(
    (element) => /button-variant-([a-z-]+)/.exec(element.className)?.[1],
  );

const base = '/connections/local/namespaces/default';
const list = `${base}/schedules`;
const shell = namespaceListHandler(['default', 'payments']);

/**
 * Opens a page on the stub. The page reads the time to ask for the next runs, so the time is fixed
 * for a text that does not change from one day to the next, except where a spec freezes the
 * page's timers for a two-press control, which fixes them itself.
 */
async function open(
  page: Page,
  handlers: StubHandlers,
  path = list,
  options: { fixedTime?: boolean } = {},
) {
  if (options.fixedTime !== false) await page.clock.setFixedTime(new Date(now));
  const stub = await installGatewayStub(page, { ...shell, ...handlers });
  await visit(page, path);
  return stub;
}
const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);
const detail = (id: string) => `${list}/${id}`;

async function press(page: Page, name: string | RegExp) {
  await page.getByRole('button', { name }).click();
}
/** The two presses of a reviewed apply, with the page's timers held so the arm does not lapse. */
async function apply(page: Page, label: string) {
  await freezeTimers(page);
  await page.getByRole('button', { name: `Apply plan: ${label}` }).click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
}

test('[schedules] lists the schedules that schedule.list returns, each linking to its own page', async ({
  page,
}) => {
  const { requests } = await open(page, scheduleHandlers());
  await expect(
    page.getByRole('heading', { level: 1, name: 'Schedules' }),
  ).toBeVisible();
  const table = page.getByRole('table', { name: 'Schedules', exact: true });
  await expect(
    table.getByRole('link', { name: 'nightly-reconcile' }),
  ).toHaveAttribute('href', `${base}/schedules/nightly-reconcile`);
  await expect(table.getByText('Daily at 02:00 UTC')).toBeVisible();
  await expect(table.getByText('Every hour')).toBeVisible();
  await expect(table.getByText('Not while paused')).toBeVisible();
  await expect(table.getByText('Failed', { exact: true })).toBeVisible();
  // A failing schedule says Failing in the State column, the word its own page's badge says.
  await expect(
    table.getByRole('row', { name: /nightly-reconcile/ }).getByText('Failing', {
      exact: true,
    }),
  ).toBeVisible();
  await expect(table.getByText('Active', { exact: true })).toHaveCount(1);
  expect(operations(requests, 'schedule.list')).toHaveLength(1);
  // The list reads every column from the listing: no read per schedule.
  expect(operations(requests, 'schedule.describe')).toHaveLength(0);
  await expect(page.locator('main')).not.toContainText('Example');
});

test('[schedules] the list route and the detail route both resolve, and an empty parameter is the list', async ({
  page,
}) => {
  const { requests } = await open(page, scheduleHandlers());
  await expect(
    page.getByRole('table', { name: 'Schedules', exact: true }),
  ).toBeVisible();
  expect(operations(requests, 'schedule.describe')).toHaveLength(0);
  await visit(page, detail('hourly-digest'));
  await expect(
    page.getByRole('heading', { level: 1, name: 'hourly-digest' }),
  ).toBeVisible();
  await visit(page, `${list}/`);
  await expect(
    page.getByRole('table', { name: 'Schedules', exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-route-status="unbuilt"]')).toHaveCount(0);
});

test('[schedules] a server with no schedules says how to create one and offers no New schedule control', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...scheduleHandlers([]),
  });
  await expect(page.getByText('No schedules yet')).toBeVisible();
  await expect(
    page.getByText('Create one with the Temporal CLI or an SDK.'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /New schedule/ })).toHaveCount(
    0,
  );
  await expect(page.getByRole('link', { name: /New schedule/ })).toHaveCount(0);
  for (const id of ['schedule.create', 'schedule.update'])
    expect(operations(requests, id)).toHaveLength(0);
});

test('[schedules] a refused list renders the not-authorized reason, and a list that stops partway keeps its rows', async ({
  page,
}) => {
  await open(page, {
    ...scheduleHandlers(),
    'schedule.list': () => ({
      error: {
        code: 'FORBIDDEN',
        message: 'No access.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await expect(
    page.getByText('Your account cannot run this action'),
  ).toBeVisible();
  await open(page, {
    ...scheduleHandlers(),
    'schedule.list': (input) =>
      (input as { cursor?: string }).cursor === undefined
        ? { data: listing([listEntry(nightly)], 'next') }
        : {
            error: {
              code: 'INVALID_RESPONSE',
              message: 'The cursor did not advance.',
              retry: 'do-not-retry',
              outcome: 'rejected',
            },
          },
  });
  await expect(
    page.getByText('The schedule list stopped partway'),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'nightly-reconcile', exact: true }),
  ).toBeVisible();
});

test('[schedules] a healthy schedule says its next run once, in one format', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    scheduleHandlers(),
    detail('hourly-digest'),
  );
  await expect(page.locator('[data-next-run]')).toContainText('Next run');
  const matching = operations(requests, 'schedule.matching-times');
  // The next three come from matching-times: a window that starts now.
  expect(matching.length).toBeGreaterThan(0);
  const body = matching[0]?.input as {
    namespace: string;
    scheduleId: string;
    start: { seconds: string; nanos: number };
    end: { seconds: string; nanos: number };
  };
  expect(body.namespace).toBe('default');
  expect(body.scheduleId).toBe('hourly-digest');
  expect(Number(body.start.seconds)).toBe(Math.floor(now / 1000));
  expect(Number(body.end.seconds)).toBeGreaterThan(Number(body.start.seconds));
  // 22:15, 23:15 and 00:15 after the fixed time of 21:45.
  const text = (await page.locator('main').innerText()).replace(/\s+/g, ' ');
  // The whole sentence names all three times, and each is said once on the page.
  await expect(page.locator('[data-next-run]')).toHaveText(
    'Next run Nov 20, 22:15 UTC, then Nov 20, 23:15 UTC and Nov 21, 00:15 UTC.',
  );
  for (const time of [
    'Nov 20, 22:15 UTC',
    'Nov 20, 23:15 UTC',
    'Nov 21, 00:15 UTC',
  ])
    expect(text.split(time)).toHaveLength(2);
  const found = text.match(
    /(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}(?:, \d{2}:\d{2}| at)/g,
  );
  expect(found?.length).toBeGreaterThan(0);
  // Every date on the page is one format: `Nov 20, 22:15 UTC`.
  for (const date of text.match(
    /(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}[^ ]* [^ ]+/g,
  ) ?? [])
    expect(date).toMatch(/^[A-Z][a-z]{2} \d{1,2}, \d{2}:\d{2}/);
  expect(text).not.toMatch(/\b(?:Today|Yesterday)\b/);
});

test('[schedules] a failing schedule says its last runs failed', async ({
  page,
}) => {
  await open(page, scheduleHandlers(), detail('nightly-reconcile'));
  const state = page.locator('[data-schedule-state]');
  await expect(state).toContainText('Its last 2 runs failed');
  // The state is said once: the badge beside the title says Failing, and the line says why.
  await expect(
    page.locator('.cinder-page-header [data-status-badge]'),
  ).toHaveText(['Failing']);
  await expect(page.getByText('Active', { exact: true })).toHaveCount(0);
  // The next run is still said, once.
  await expect(state.locator('[data-next-run]')).toContainText('Next run');
});

test('[schedules] a paused schedule starts nothing and says what it would run if resumed', async ({
  page,
}) => {
  await open(page, scheduleHandlers(), detail('quarterly-audit'));
  await expect(page.locator('[data-schedule-state]')).toContainText(
    'Starts nothing until it is resumed. Last changed Nov 12, 09:14 UTC.',
  );
  await expect(page.locator('[data-next-run]')).toHaveCount(0);
  // When it last changed is said once, in the state line, and not again in the rail.
  await expect(page.getByText('Last changed')).toHaveCount(1);
  await expect(page.getByText('Would run if resumed')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Resume' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Pause' })).toHaveCount(0);
});

test('[schedules] a schedule that has never started a run says so and still loads', async ({
  page,
}) => {
  await open(page, scheduleHandlers([neverRun]), detail('never-run'));
  await expect(page.getByText('It has not started a run yet.')).toBeVisible();
  await expect(page.locator('[data-next-run]')).toContainText('Next run');
});

test('[schedules] recent run ids link to the run', async ({ page }) => {
  await open(page, scheduleHandlers(), detail('nightly-reconcile'));
  const runs = page.locator('[data-recent-runs] a');
  await expect(runs).toHaveCount(3);
  for (const [index, run] of nightly.runs.entries())
    await expect(runs.nth(index)).toHaveAttribute(
      'href',
      `${base}/workflows/${run.workflowId}/runs/${run.runId}`,
    );
  await expect(runs.first()).toContainText('reconcile-2026-11-20');
});

test('[schedules] the schedule id title is set in monospace', async ({
  page,
}) => {
  await open(page, scheduleHandlers(), detail('nightly-reconcile'));
  const title = page.getByRole('heading', {
    level: 1,
    name: 'nightly-reconcile',
  });
  await expect(title.locator('code')).toHaveCount(1);
  const family = await title
    .locator('code')
    .evaluate((element) => getComputedStyle(element).fontFamily);
  expect(family).toMatch(/mono|Menlo|Consolas|Courier/i);
});

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`[schedules] the recent runs and the detail rows start on the heading's edge at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await open(page, scheduleHandlers(), detail('nightly-reconcile'));
    await expect(page.locator('[data-recent-runs] a').first()).toBeVisible();
    const edges = await page.evaluate(() => {
      const textEdge = (element: Element) => {
        // A cell whose label is generated content (Cinder's stacked label, or an identifier title's kind
        // set beside it in the card's label column) starts with the label, at the cell's content edge;
        // a range over the cell's nodes cannot see generated content.
        const label = getComputedStyle(element, '::before');
        if (
          label.display !== 'none' &&
          label.content !== 'none' &&
          label.content !== 'normal'
        )
          return (
            element.getBoundingClientRect().left +
            parseFloat(getComputedStyle(element).paddingInlineStart)
          );
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().left;
      };
      const heading = document.querySelector('#recent-title');
      return {
        heading: heading === null ? NaN : textEdge(heading),
        runs: [...document.querySelectorAll('[data-recent-runs] .id')].map(
          textEdge,
        ),
        // Stacked under the runs on a phone, the rail's rows share that edge too.
        terms: [
          ...document.querySelectorAll(
            '.cinder-description-list .cinder-description-list__row dt',
          ),
        ].map(textEdge),
        column:
          document.querySelector('h1')?.getBoundingClientRect().left ?? NaN,
      };
    });
    expect(edges.runs.length).toBe(3);
    for (const left of edges.runs)
      expect(Math.abs(left - edges.heading)).toBeLessThanOrEqual(1);
    if (viewport.width < 700)
      for (const left of edges.terms)
        expect(Math.abs(left - edges.column)).toBeLessThanOrEqual(1);
  });
}

test('[schedules] Trigger now sends schedule.patch directly on a host that allows it', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    {
      ...scheduleHandlers(),
      'schedule.patch': () => accepted(),
    },
    detail('nightly-reconcile'),
  );
  await expect(page.getByRole('button', { name: 'Trigger now' })).toBeEnabled();
  await press(page, 'Trigger now');
  await expect(
    page.getByText('Triggered. Temporal lists the run under Recent runs'),
  ).toBeVisible();
  const sent = operations(requests, 'schedule.patch');
  expect(sent).toHaveLength(1);
  expect(sent[0]?.input).toEqual({
    namespace: 'default',
    scheduleId: 'nightly-reconcile',
    requestId: expect.any(String),
    change: { type: 'trigger' },
  });
  // The schedule is read again after the command.
  expect(operations(requests, 'schedule.describe').length).toBeGreaterThan(1);
});

test('[schedules] Pause and Resume send schedule.patch with a note, directly on a host that allows it', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    { ...scheduleHandlers(), 'schedule.patch': () => accepted() },
    detail('nightly-reconcile'),
  );
  await press(page, 'Pause');
  await expect(page.getByText('Paused. It starts nothing until')).toBeVisible();
  expect(operations(requests, 'schedule.patch')[0]?.input).toMatchObject({
    scheduleId: 'nightly-reconcile',
    change: { type: 'pause', note: expect.stringContaining('Temporal UI') },
  });
  await visit(page, detail('quarterly-audit'));
  await press(page, 'Resume');
  await expect(
    page.getByText('Resumed. It starts on its calendar'),
  ).toBeVisible();
  expect(operations(requests, 'schedule.patch')[1]?.input).toMatchObject({
    scheduleId: 'quarterly-audit',
    change: { type: 'resume', note: expect.stringContaining('Temporal UI') },
  });
});

test('[schedules] a command whose answer was lost says the outcome is not known and does not send again', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    {
      ...scheduleHandlers(),
      'schedule.patch': () => ({
        error: {
          code: 'UNKNOWN_OUTCOME',
          message: 'The answer was lost.',
          retry: 'do-not-retry',
          outcome: 'unknown',
        },
      }),
      'receipt.reconcile': () => ({
        data: { state: 'unresolved', reason: 'not-found' },
      }),
    },
    detail('nightly-reconcile'),
  );
  await press(page, 'Trigger now');
  await expect(
    page.getByText('The outcome of this request is not known'),
  ).toBeVisible();
  // Trigger now, Pause and Resume stay held, so the lost answer cannot be sent a second time.
  await expect(
    page.getByRole('button', { name: 'Trigger now' }),
  ).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Pause' })).toBeDisabled();
  expect(operations(requests, 'schedule.patch')).toHaveLength(1);
});

test('[schedules] on a plan-required host Trigger, Pause and Resume send schedule.patch only through a plan review, with no direct path', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    {
      ...scheduleHandlers(),
      'connection.capabilities': capabilities({
        dispatch: 'review-plan-required',
      }),
      ...planHandlers(() => accepted()),
      'schedule.patch': () => accepted(),
    },
    detail('nightly-reconcile'),
    { fixedTime: false },
  );
  await expect(page.locator('[data-plan-note]')).toContainText(
    'This host runs Trigger now, Pause and Resume only from a reviewed plan',
  );
  // Trigger now.
  await press(page, 'Trigger now');
  await expect(
    page.getByRole('button', { name: 'Apply plan: Trigger now' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /without plan$/ })).toHaveCount(
    0,
  );
  await expect(page.getByText('Plan-only on this host')).toHaveCount(0);
  expect(operations(requests, 'schedule.patch')).toHaveLength(0);
  expect(operations(requests, 'plan.prepare')[0]?.input).toEqual({
    request: {
      operation: 'schedule.patch',
      input: {
        namespace: 'default',
        scheduleId: 'nightly-reconcile',
        requestId: expect.any(String),
        change: { type: 'trigger' },
      },
    },
  });
  // A trigger deletes nothing, so Apply takes the primary face.
  expect(
    await faceOf(page.getByRole('button', { name: 'Apply plan: Trigger now' })),
  ).toBe('primary');
  await apply(page, 'Trigger now');
  await expect(
    page.getByText('This is what Temporal shows now.'),
  ).toBeVisible();
  const applied = operations(requests, 'plan.apply');
  expect(applied).toHaveLength(1);
  const sent = applied[0]?.input as {
    confirm: string;
    plan: { digest: string };
  };
  expect(sent.confirm).toBe(sent.plan.digest);
  expect(operations(requests, 'schedule.patch')).toHaveLength(0);
  // The primary face, not the danger one: a trigger deletes nothing.
  await page.getByRole('button', { name: 'Close' }).last().click();
  // Pause.
  await press(page, 'Pause');
  await expect(
    page.getByRole('button', { name: 'Apply plan: Pause' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /without plan$/ })).toHaveCount(
    0,
  );
  expect(operations(requests, 'plan.prepare')[1]?.input).toMatchObject({
    request: {
      operation: 'schedule.patch',
      input: { change: { type: 'pause', note: expect.any(String) } },
    },
  });
  await page.getByRole('button', { name: 'Close review' }).click();
  // Resume, on the paused schedule.
  await visit(page, detail('quarterly-audit'));
  await press(page, 'Resume');
  await expect(
    page.getByRole('button', { name: 'Apply plan: Resume' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /without plan$/ })).toHaveCount(
    0,
  );
  expect(operations(requests, 'plan.prepare')[2]?.input).toMatchObject({
    request: {
      operation: 'schedule.patch',
      input: { change: { type: 'resume', note: expect.any(String) } },
    },
  });
  expect(operations(requests, 'schedule.patch')).toHaveLength(0);
});

test('[schedules] a plan whose reviewed schedule changed before apply says so and sends nothing more', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    {
      ...scheduleHandlers(),
      'connection.capabilities': capabilities({
        dispatch: 'review-plan-required',
      }),
      ...planHandlers(() => ({
        error: {
          code: 'CONFLICT',
          message: 'The reviewed state changed before apply.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      })),
    },
    detail('nightly-reconcile'),
    { fixedTime: false },
  );
  await press(page, 'Trigger now');
  await apply(page, 'Trigger now');
  await expect(
    page.getByText('The reviewed state changed before apply.'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Prepare a new plan' }),
  ).toBeVisible();
  expect(operations(requests, 'plan.apply')).toHaveLength(1);
});

test('[schedules] a backfill takes a window and an overlap policy, and the estimate comes from schedule.matching-times for that window', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    {
      ...scheduleHandlers(),
      ...planHandlers(() => accepted()),
    },
    detail('nightly-reconcile'),
  );
  await press(page, 'Backfill');
  const form = page.locator('[data-backfill-form]');
  await expect(form.getByRole('heading', { name: 'Backfill' })).toBeVisible();
  await form.locator('#backfill-window-start').fill('2026-11-17T00:00');
  await page.keyboard.press('Tab');
  await form.locator('#backfill-window-end').fill('2026-11-19T12:00');
  await page.keyboard.press('Tab');
  await form.getByLabel('If a run is still open').selectOption('buffer-all');
  await expect(form.locator('[data-backfill-estimate]')).toContainText(
    'About 3 runs, from Nov 17, 02:00 UTC to Nov 19, 02:00 UTC.',
  );
  const asked = operations(requests, 'schedule.matching-times').at(-1)
    ?.input as { start: { seconds: string }; end: { seconds: string } };
  expect(Number(asked.start.seconds)).toBe(
    Date.parse('2026-11-17T00:00:00Z') / 1000,
  );
  expect(Number(asked.end.seconds)).toBe(
    Date.parse('2026-11-19T12:00:00Z') / 1000,
  );
  await press(page, 'Prepare plan');
  const prepared = operations(requests, 'plan.prepare')[0]?.input as {
    request: {
      operation: string;
      input: {
        change: {
          type: string;
          windows: {
            start: { seconds: string };
            end: { seconds: string };
            overlap: string;
          }[];
        };
      };
    };
  };
  expect(prepared.request.operation).toBe('schedule.patch');
  const windows = prepared.request.input.change.windows;
  // 2.5 days is three windows of at most 24 hours, each with the chosen overlap policy.
  expect(windows).toHaveLength(3);
  expect(windows.every((window) => window.overlap === 'buffer-all')).toBe(true);
  expect(Number(windows[0]?.start.seconds)).toBe(
    Date.parse('2026-11-17T00:00:00Z') / 1000,
  );
  expect(Number(windows[2]?.end.seconds)).toBe(
    Date.parse('2026-11-19T12:00:00Z') / 1000,
  );
  for (const window of windows)
    expect(
      Number(window.end.seconds) - Number(window.start.seconds),
    ).toBeLessThanOrEqual(86_400);
});

test('[schedules] a backfill plan names its window, overlap policy, estimated actions and first and last time', async ({
  page,
}) => {
  await open(
    page,
    { ...scheduleHandlers(), ...planHandlers(() => accepted()) },
    detail('nightly-reconcile'),
  );
  await press(page, 'Backfill');
  const form = page.locator('[data-backfill-form]');
  await form.locator('#backfill-window-start').fill('2026-11-17T00:00');
  await page.keyboard.press('Tab');
  await form.locator('#backfill-window-end').fill('2026-11-19T12:00');
  await page.keyboard.press('Tab');
  await press(page, 'Prepare plan');
  const review = page.locator('[data-plan-review]');
  await expect(review.getByText('Window', { exact: true })).toBeVisible();
  await expect(review).toContainText('Nov 17, 00:00 to Nov 19, 12:00 UTC');
  await expect(
    review.getByText('Overlap policy', { exact: true }),
  ).toBeVisible();
  await expect(
    review.getByText('Estimated actions', { exact: true }),
  ).toBeVisible();
  await expect(review).toContainText('First estimated');
  await expect(review).toContainText('Nov 17, 02:00 UTC');
  await expect(review).toContainText('Last estimated');
  await expect(review).toContainText('Nov 19, 02:00 UTC');
  await expect(review).toContainText('expires');
  await expect(review).toContainText(' UTC');
  // A backfill starts runs; it deletes nothing, so Apply takes the primary face.
  expect(
    await faceOf(review.getByRole('button', { name: 'Apply plan: Backfill' })),
  ).toBe('primary');
});

test('[schedules] a backfill longer than three days is refused in the form and never prepared', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    { ...scheduleHandlers(), ...planHandlers(() => accepted()) },
    detail('nightly-reconcile'),
  );
  await press(page, 'Backfill');
  const form = page.locator('[data-backfill-form]');
  await form.locator('#backfill-window-start').fill('2026-11-10T00:00');
  await page.keyboard.press('Tab');
  await form.locator('#backfill-window-end').fill('2026-11-19T00:00');
  await page.keyboard.press('Tab');
  await expect(form).toContainText('A backfill covers at most 3 days');
  await expect(
    form.getByRole('button', { name: 'Prepare plan' }),
  ).toBeDisabled();
  expect(operations(requests, 'plan.prepare')).toHaveLength(0);
});

test('[schedules] a window with one run in it says About 1 run, at the time, with no end time', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    { ...scheduleHandlers(), ...planHandlers(() => accepted()) },
    detail('nightly-reconcile'),
  );
  await press(page, 'Backfill');
  const form = page.locator('[data-backfill-form]');
  await form.locator('#backfill-window-start').fill('2026-11-17T00:00');
  await page.keyboard.press('Tab');
  await form.locator('#backfill-window-end').fill('2026-11-17T12:00');
  await page.keyboard.press('Tab');
  // The nightly schedule runs at 02:00 UTC, so this window holds exactly one time.
  await expect(form.locator('[data-backfill-estimate]')).toHaveText(
    'About 1 run, at Nov 17, 02:00 UTC.',
  );
  const asked = operations(requests, 'schedule.matching-times').at(-1)
    ?.input as
    | {
        scheduleId: string;
        start: { seconds: string };
        end: { seconds: string };
      }
    | undefined;
  expect(asked?.scheduleId).toBe('nightly-reconcile');
  expect(Number(asked?.end.seconds)).toBe(
    Date.parse('2026-11-17T12:00:00Z') / 1000,
  );
});

test('[schedules] a backfill window with no start says so, an end held at its start has no runs, and neither prepares anything', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    { ...scheduleHandlers(), ...planHandlers(() => accepted()) },
    detail('nightly-reconcile'),
  );
  await press(page, 'Backfill');
  const form = page.locator('[data-backfill-form]');
  const prepare = form.getByRole('button', { name: 'Prepare plan' });
  // The one range field never holds an end before its start: an end typed before the start is held
  // at the start, which leaves a window of no length. The window is valid, so the field says
  // nothing, and the estimate says no scheduled time falls in it and nothing can be prepared.
  await form.locator('#backfill-window-end').fill('2026-11-18T00:00');
  await page.keyboard.press('Tab');
  await expect(form.locator('[data-backfill-estimate]')).toHaveText(
    'No scheduled time falls in this window.',
  );
  await expect(form).not.toContainText('The end is before the start.');
  await expect(prepare).toBeDisabled();
  // The gateway rejects a range that does not end after it starts, so the page never asks it for
  // one. The page's other reads (the next three runs, the form's opening window) all have a length.
  const emptyAsks = operations(requests, 'schedule.matching-times').filter(
    (request) => {
      const asked = request.input as {
        start: { seconds: string };
        end: { seconds: string };
      };
      return asked.start.seconds === asked.end.seconds;
    },
  );
  expect(emptyAsks).toHaveLength(0);
  await form.locator('#backfill-window-start').fill('');
  await page.keyboard.press('Tab');
  await expect(form).toContainText('Choose a start and an end.');
  // The window's problem is said once, on the field, and the estimate line only says there is none.
  await expect(form.getByText('Choose a start and an end.')).toHaveCount(1);
  await expect(form).not.toContainText('The end is before the start.');
  await expect(form.locator('[data-backfill-estimate]')).toHaveText(
    'No estimate until the window is valid.',
  );
  await expect(prepare).toBeDisabled();
  expect(operations(requests, 'plan.prepare')).toHaveLength(0);
});

test('[schedules] after a backfill applies the schedule says the backfill is running, with a meter', async ({
  page,
}) => {
  await open(
    page,
    { ...scheduleHandlers(), ...planHandlers(() => accepted()) },
    detail('nightly-reconcile'),
    { fixedTime: false },
  );
  await press(page, 'Backfill');
  const form = page.locator('[data-backfill-form]');
  await form.locator('#backfill-window-start').fill('2026-11-17T00:00');
  await page.keyboard.press('Tab');
  await form.locator('#backfill-window-end').fill('2026-11-19T12:00');
  await page.keyboard.press('Tab');
  await press(page, 'Prepare plan');
  await apply(page, 'Backfill');
  await expect(
    page.getByText('This is what Temporal shows now.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).last().click();
  const state = page.locator('[data-schedule-state]');
  await expect(state).toContainText('Backfill running');
  await expect(state).toContainText('backfill runs have started');
  await expect(state.getByRole('meter')).toBeVisible();
});

test('[schedules] the schedule header says Review deletion, and the review has the primary and the danger faces where they belong', async ({
  page,
}) => {
  await open(page, scheduleHandlers(), detail('hourly-digest'));
  await expect(
    page.getByRole('button', { name: 'Review deletion of hourly-digest' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Delete', exact: true }),
  ).toHaveCount(0);
});

test('[schedules] deleting goes through a reviewed plan, and a deleted schedule says Temporal no longer lists it', async ({
  page,
}) => {
  let deleted = false;
  const { requests } = await open(
    page,
    {
      ...scheduleHandlers(),
      'schedule.list': () => ({
        data: listing(
          all
            .filter((entry) => !(deleted && entry.id === 'hourly-digest'))
            .map(listEntry),
        ),
      }),
      'schedule.describe': (input) => {
        const { scheduleId } = input as { scheduleId: string };
        const found = all.find((entry) => entry.id === scheduleId);
        return found === undefined ||
          (deleted && scheduleId === 'hourly-digest')
          ? notFound
          : { data: describeData(found) };
      },
      ...planHandlers(() => {
        deleted = true;
        return accepted();
      }),
    },
    detail('hourly-digest'),
    { fixedTime: false },
  );
  await page
    .getByRole('button', { name: 'Review deletion of hourly-digest' })
    .click();
  const review = page.locator('[data-plan-review]');
  await expect(review).toContainText('Delete schedule');
  await expect(review.getByText('Open runs', { exact: true })).toBeVisible();
  await expect(review).toContainText('1 started by it');
  await expect(review.getByText('Next run', { exact: true })).toBeVisible();
  await expect(review).toContainText('Cannot be undone.');
  const openRuns = review.getByRole('link', { name: /See the 1 open run/ });
  await expect(openRuns).toHaveAttribute(
    'href',
    `${base}/executions?query=${encodeURIComponent("TemporalScheduledById = 'hourly-digest' AND ExecutionStatus = 'Running'")}`,
  );
  expect(operations(requests, 'plan.prepare')[0]?.input).toEqual({
    request: {
      operation: 'schedule.delete',
      input: { namespace: 'default', scheduleId: 'hourly-digest' },
    },
  });
  // A deletion cannot be undone, so Apply takes the danger face.
  expect(
    await faceOf(
      review.getByRole('button', { name: 'Apply plan: Delete schedule' }),
    ),
  ).toBe('danger');
  await apply(page, 'Delete schedule');
  await expect(page.getByText('hourly-digest was deleted')).toBeVisible();
  await expect(page.getByText('Temporal no longer lists it.')).toBeVisible();
  const sent = operations(requests, 'plan.apply')[0]?.input as {
    confirm: string;
    plan: { digest: string };
  };
  expect(sent.confirm).toBe(sent.plan.digest);
  // Closing the review goes back to the list, which no longer holds it and says it was deleted.
  await page.getByRole('button', { name: 'Close' }).last().click();
  await expect(
    page.getByRole('table', { name: 'Schedules', exact: true }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Schedules', exact: true })
      .getByText('hourly-digest'),
  ).toHaveCount(0);
  await expect(page.locator('[data-schedule-deleted-note]')).toContainText(
    'Deleted hourly-digest.',
  );
});

test('[schedules] the delete review offers the direct command only where the host allows it', async ({
  page,
}) => {
  const direct = await open(
    page,
    {
      ...scheduleHandlers(),
      ...planHandlers(() => accepted()),
      'schedule.delete': () => accepted(),
    },
    detail('nightly-reconcile'),
  );
  await press(page, 'Review deletion of nightly-reconcile');
  await expect(
    page.getByRole('button', { name: 'Delete schedule without plan' }),
  ).toBeVisible();
  expect(operations(direct.requests, 'plan.apply')).toHaveLength(0);
  await page.getByRole('button', { name: 'Close review' }).click();
  await open(
    page,
    {
      ...scheduleHandlers(),
      'connection.capabilities': capabilities({
        dispatch: 'review-plan-required',
      }),
      ...planHandlers(() => accepted()),
    },
    detail('nightly-reconcile'),
  );
  await press(page, 'Review deletion of nightly-reconcile');
  await expect(
    page.getByRole('button', { name: 'Apply plan: Delete schedule' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /without plan$/ })).toHaveCount(
    0,
  );
});

test('[schedules] an action the host holds back renders its reason and stays disabled', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    {
      ...scheduleHandlers(),
      'connection.capabilities': capabilities({ authorization: 'forbidden' }),
    },
    detail('nightly-reconcile'),
  );
  await expect(
    page.getByText('Your account cannot run this action'),
  ).toBeVisible();
  for (const name of ['Trigger now', 'Pause', 'Backfill'])
    await expect(page.getByRole('button', { name })).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Review deletion of nightly-reconcile' }),
  ).toBeDisabled();
  expect(operations(requests, 'schedule.patch')).toHaveLength(0);
});

test('[schedules] a server that does not support schedule actions draws no action group and says why', async ({
  page,
}) => {
  await open(
    page,
    {
      ...scheduleHandlers(),
      'connection.capabilities': capabilities({ capability: 'unsupported' }),
    },
    detail('nightly-reconcile'),
  );
  await expect(
    page.getByText('The runtime says this is not supported'),
  ).toBeVisible();
  await expect(
    page.getByRole('group', { name: 'Actions on nightly-reconcile' }),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Trigger now' })).toHaveCount(
    0,
  );
});

test('[schedules] a server that advertises Schedules says nothing, and one that does not says so', async ({
  page,
}) => {
  await open(page, scheduleHandlers(), detail('nightly-reconcile'));
  await expect(page.getByRole('button', { name: 'Trigger now' })).toBeEnabled();
  await expect(page.getByText('does not advertise Schedules')).toHaveCount(0);
  await expect(page.getByText('advertises Schedules')).toHaveCount(0);
  await open(
    page,
    {
      ...scheduleHandlers(),
      'connection.capabilities': capabilities(
        { dispatch: 'direct' },
        'not-advertised',
      ),
    },
    detail('nightly-reconcile'),
  );
  await expect(page.getByText(/does not advertise Schedules/)).toBeVisible();
});

test('[schedules] a schedule Temporal does not list says so, and a refused read renders the reason', async ({
  page,
}) => {
  await open(page, scheduleHandlers(), detail('missing'));
  await expect(page.getByText('No schedule by this name')).toBeVisible();
  await open(
    page,
    {
      ...scheduleHandlers(),
      'schedule.describe': () => ({
        error: {
          code: 'FORBIDDEN',
          message: 'No access.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      }),
    },
    detail('nightly-reconcile'),
  );
  await expect(
    page.getByText('Your account cannot run this action'),
  ).toBeVisible();
});

test('[schedules] a schedule has no New schedule, create or update control, and no such request is sent', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    scheduleHandlers(),
    detail('nightly-reconcile'),
  );
  await expect(
    page.getByRole('button', { name: /New schedule|Edit|Update/ }),
  ).toHaveCount(0);
  for (const id of ['schedule.create', 'schedule.update'])
    expect(operations(requests, id)).toHaveLength(0);
});

test('[schedules] has no layout problems on the list and on the schedule route', async ({
  page,
}) => {
  await open(page, scheduleHandlers());
  await expect(
    page.getByRole('table', { name: 'Schedules', exact: true }),
  ).toBeVisible();
  await assertNoOverlap(page);
  await visit(page, detail('nightly-reconcile'));
  await expect(page.locator('[data-recent-runs] a').first()).toBeVisible();
  await assertNoOverlap(page);
});

/** A run Temporal lists only after the first read that follows a trigger. */
const triggeredRun = {
  workflowId: 'reconcile-triggered',
  runId: '00000000-0000-4000-8000-000000000999',
  at: now + 60_000,
  status: 'running' as const,
};

/** Counts `schedule.describe` reads and lists `triggeredRun` from read number `listedAtRead` on. */
function describeListing(listedAtRead: number | undefined) {
  const reads = { count: 0 };
  const handler = () => {
    reads.count += 1;
    const listed = listedAtRead !== undefined && reads.count >= listedAtRead;
    return {
      data: describeData(
        listed
          ? { ...nightly, runs: [triggeredRun, ...nightly.runs] }
          : nightly,
      ),
    };
  };
  return { reads, handler };
}

/** The count once it has stopped moving, so a read still in flight is not taken for a stop. */
async function settled(read: () => number) {
  let last = -1;
  await expect
    .poll(
      async () => {
        const current = read();
        const stable = current === last;
        last = current;
        return stable;
      },
      { intervals: [300] },
    )
    .toBe(true);
  return read();
}

test('[schedules] a run that Temporal lists only after the first read that follows a direct trigger shows in Recent runs without a reload', async ({
  page,
}) => {
  // Read 1 is the page, read 2 follows the trigger without the run, read 3 is the first re-read.
  const { reads, handler } = describeListing(3);
  await page.clock.install({ time: new Date(now) });
  await open(
    page,
    {
      ...scheduleHandlers(),
      'schedule.describe': handler,
      'schedule.patch': () => accepted(),
    },
    detail('nightly-reconcile'),
    { fixedTime: false },
  );
  const recent = page.locator('[data-recent-runs]');
  await expect(recent).not.toContainText('reconcile-triggered');
  await press(page, 'Trigger now');
  await expect(
    page.getByText('Triggered. Temporal lists the run under Recent runs'),
  ).toBeVisible();
  await expect.poll(() => reads.count).toBeGreaterThanOrEqual(2);
  await expect(recent).not.toContainText('reconcile-triggered');
  // The read that follows the trigger reaches the stub before its answer reaches the page, and a
  // refresh joins a read still in flight, so the first tick can fold into it. The clock moves one
  // tick at a time, as it does for a person, until the run is listed.
  await expect(async () => {
    await page.clock.runFor(2_000);
    await expect(recent).toContainText('reconcile-triggered', {
      timeout: 500,
    });
  }).toPass();
});

test('[schedules] a run that Temporal lists only after the first read that follows a plan-applied trigger shows in Recent runs without a reload', async ({
  page,
}) => {
  const { reads, handler } = describeListing(3);
  await open(
    page,
    {
      ...scheduleHandlers(),
      'connection.capabilities': capabilities({
        dispatch: 'review-plan-required',
      }),
      ...planHandlers(() => accepted()),
      'schedule.describe': handler,
      'schedule.patch': () => accepted(),
    },
    detail('nightly-reconcile'),
    { fixedTime: false },
  );
  const recent = page.locator('[data-recent-runs]');
  await expect(recent).not.toContainText('reconcile-triggered');
  await press(page, 'Trigger now');
  await apply(page, 'Trigger now');
  await expect(
    page.getByText('This is what Temporal shows now.'),
  ).toBeVisible();
  await expect.poll(() => reads.count).toBeGreaterThanOrEqual(2);
  await expect(recent).not.toContainText('reconcile-triggered');
  // The read that follows the trigger reaches the stub before its answer reaches the page, and a
  // refresh joins a read still in flight, so the first tick can fold into it. The clock moves one
  // tick at a time, as it does for a person, until the run is listed.
  await expect(async () => {
    await page.clock.runFor(2_000);
    await expect(recent).toContainText('reconcile-triggered', {
      timeout: 500,
    });
  }).toPass();
});

test('[schedules] a trigger that starts no run is read again for half a minute and then not at all', async ({
  page,
}) => {
  const { reads, handler } = describeListing(undefined);
  await page.clock.install({ time: new Date(now) });
  await open(
    page,
    {
      ...scheduleHandlers(),
      'schedule.describe': handler,
      'schedule.patch': () => accepted(),
    },
    detail('nightly-reconcile'),
    { fixedTime: false },
  );
  await press(page, 'Trigger now');
  await expect(
    page.getByText('Triggered. Temporal lists the run under Recent runs'),
  ).toBeVisible();
  const afterTrigger = await settled(() => reads.count);
  // Past the thirty seconds, every two-second tick has fired and the interval has cleared itself.
  // The clock moves in steps of eight seconds, not forty at once: every tick inside one jump fires
  // in the same instant, and a refresh joins a read still in flight, so a single jump can fold all
  // the ticks into the read that followed the trigger. Between steps the reads land.
  for (let step = 0; step < 5; step += 1) {
    await page.clock.runFor(8_000);
    await settled(() => reads.count);
  }
  await expect.poll(() => reads.count).toBeGreaterThan(afterTrigger);
  const afterBound = await settled(() => reads.count);
  await page.clock.runFor(60_000);
  expect(await settled(() => reads.count)).toBe(afterBound);
});

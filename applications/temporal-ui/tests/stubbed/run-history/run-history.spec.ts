import { expect, test, type Locator, type Page } from '@playwright/test';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { fontFamilies } from '../../fixtures/run-now/open-run.ts';
import {
  nextRunId,
  runPath,
  scenarios,
} from '../../fixtures/run-now/run-stubs.ts';
import {
  eventCount,
  eventIdOf,
  long,
  openHistory,
  rich,
  richOpen,
} from '../../fixtures/run-history/history-stubs.ts';

// The History tab, read from the stubbed gateway. A wide screen reads the log as a table and a
// phone as a list, so the specs that read the table's columns set the width they mean.

const wide = async (page: Page) =>
  page.setViewportSize({ width: 1280, height: 900 });
const phone = async (page: Page) =>
  page.setViewportSize({ width: 390, height: 844 });

const history = (page: Page) => page.locator('[data-run-history]');
/** The log's row for an event: a table row on a wide screen, a list item on a phone. */
const eventRow = (page: Page, id: string): Locator =>
  (page.viewportSize()?.width ?? 1280) < 640
    ? page.locator('.cinder-grouped-list-item').filter({
        has: page.locator('code', { hasText: new RegExp(`^#${id}$`) }),
      })
    : page.getByRole('row', { name: new RegExp(`^Event #${id}\\s`) });
const detail = (page: Page) => page.locator('#event-detail');

test('[run-history] has no layout problems on the run route', async ({
  page,
}) => {
  for (const scenario of [richOpen, rich, scenarios.failed, long]) {
    await openHistory(page, scenario);
    await expect(eventRow(page, '1')).toBeVisible();
    await assertNoOverlap(page);
  }
});

test('[run-history] an open run follows new events: a Signal recorded after the page loaded appears in the log, and the page says it is following', async ({
  page,
}) => {
  await wide(page);
  const { stub } = await openHistory(page, richOpen);
  await expect(page.getByText('Following new events')).toBeVisible();
  const before = eventCount(richOpen);
  await expect(history(page)).toContainText(`${before} events`);
  stub.follow.push('workflow-execution-signaled', { signalName: 'finish' });
  await expect(eventRow(page, String(before + 1))).toContainText('finish');
  await expect(history(page)).toContainText(`${before + 1} events`);
});

test('[run-history] a History gap is shown, not hidden, and each fact of it is said once: the callout says a page could not be read, a break in the log names the missing events, and the connection line says only that nothing new is followed', async ({
  page,
}) => {
  await wide(page);
  const { stub } = await openHistory(page, { status: 'running', omit: [6, 7] });
  const gap = page.locator('.cinder-callout', { hasText: 'History has a gap' });
  await expect(gap).toBeVisible();
  await expect(gap).toContainText('A page of History could not be read.');
  // The break sits in the log between the events either side of it, and names what is missing.
  const rows = history(page).getByRole('row');
  const missing = history(page).locator('[data-history-break]');
  await expect(missing).toHaveCount(1);
  await expect(missing).toHaveText('Missing: event #6 through event #7');
  await expect(
    history(page).getByRole('row', { name: /^Missing events/ }),
  ).toHaveCount(1);
  const order = await rows.evaluateAll((all) =>
    all.map((row) => row.textContent ?? ''),
  );
  const at = order.findIndex((text) => text.includes('Missing: event'));
  expect(order[at - 1]).toContain('#5');
  expect(order[at + 1]).toContain('#8');
  // Each fact once: the numbers are said by the break alone, "following" by the connection line
  // alone, and "gap" by the callout's title alone.
  const text = (await history(page).innerText()).replace(/\s+/g, ' ');
  expect(text.match(/#6/g)).toHaveLength(1);
  expect(text.match(/#7/g)).toHaveLength(1);
  expect(text.match(/following/gi)).toHaveLength(1);
  expect(text.match(/\bgap\b/gi)).toHaveLength(1);
  await expect(page.getByText('Not following new events')).toBeVisible();
  // The gap is an out-of-date connection with its own label, never a stale one.
  await expect(
    page.locator('[data-cinder-status="out-of-date"]', {
      hasText: 'Not following new events',
    }),
  ).toBeVisible();
  await expect(page.locator('[data-cinder-status="stale"]')).toHaveCount(0);
  await expect(
    page.getByText('Following new events', { exact: true }),
  ).toHaveCount(0);
  // Following stops at a gap: the stub is never asked to follow, so nothing reads on over it.
  await page.waitForTimeout(500);
  expect(
    stub.calls.filter((call) => call.operation === 'history.follow'),
  ).toHaveLength(0);
  // What was read is still there, with the gap left as a gap.
  await expect(eventRow(page, '5')).toBeVisible();
  await expect(eventRow(page, '6')).toHaveCount(0);
});

test('[run-history] in the timeline lens the gap callout reads as sentences, a space after each', async ({
  page,
}) => {
  await wide(page);
  await openHistory(
    page,
    { status: 'running', omit: [6, 7] },
    { query: '?lens=timeline' },
  );
  const gap = page.locator('.cinder-callout', { hasText: 'History has a gap' });
  await expect(gap).toContainText(
    'A page of History could not be read. Missing: event #6 through event #7.',
  );
});

test('[run-history] no type is clipped in the phone list, so two types cannot read the same', async ({
  page,
}) => {
  await phone(page);
  for (const scenario of [rich, scenarios.failed, long]) {
    await openHistory(page, scenario);
    await expect(eventRow(page, '1')).toBeVisible();
    const clipped = await page
      .locator('.cinder-grouped-list-item__title')
      .evaluateAll((titles) =>
        titles
          .filter(
            (title) =>
              title.scrollWidth > title.clientWidth + 0.5 ||
              title.scrollHeight > title.clientHeight + 0.5,
          )
          .map((title) => title.textContent?.trim()),
      );
    expect(clipped).toEqual([]);
  }
  // The word every workflow event shares is left out, so the long types still end in what differs.
  await openHistory(page, rich);
  await expect(eventRow(page, '18')).toContainText('Child workflow completed');
});

test('[run-history] the timeline legend names only what the chart draws: waiting for a worker shows when a bar waited and is left out when none did', async ({
  page,
}) => {
  await wide(page);
  await openHistory(page, rich, { query: '?lens=timeline' });
  const legend = page.getByRole('list', { name: 'Legend' });
  await expect(legend).toContainText('Waiting for a worker');
  expect(
    await page.locator('[data-frontier] .waiting').count(),
  ).toBeGreaterThan(0);
  await openHistory(
    page,
    { status: 'completed', bare: true },
    {
      query: '?lens=timeline',
    },
  );
  await expect(page.locator('[data-frontier]')).toBeVisible();
  await expect(page.locator('[data-frontier] .waiting')).toHaveCount(0);
  await expect(legend).not.toContainText('Waiting for a worker');
});

test('[run-history] a run that continued as new names the run that carries on from it and links to it', async ({
  page,
}) => {
  await wide(page);
  const closing = eventIdOf(
    scenarios.continuedAsNew,
    'workflow-execution-continued-as-new',
  );
  await openHistory(page, scenarios.continuedAsNew, {
    query: `?event=${closing}`,
  });
  const related = detail(page).getByRole('link', { name: /Continued as/ });
  await expect(related).toHaveAttribute('href', runPath(nextRunId));
  await expect(detail(page)).toContainText(`Run …${nextRunId.slice(-6)}`);
  // An event that leads nowhere offers no link.
  await openHistory(page, scenarios.continuedAsNew, {
    query: `?event=${eventIdOf(scenarios.continuedAsNew, 'timer-fired')}`,
  });
  await expect(detail(page)).toBeVisible();
  await expect(detail(page).getByRole('link')).toHaveCount(0);
});

test('[run-history] events that cannot be read say why: a refusal of access draws the reason it names and no empty log', async ({
  page,
}) => {
  await wide(page);
  await openHistory(page, scenarios.open, {
    handlers: {
      'history.page': async () => ({
        error: {
          code: 'FORBIDDEN',
          message: 'Not allowed.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      }),
    },
  });
  await expect(
    page.locator('[data-run-history] [data-read-failure="FORBIDDEN"]'),
  ).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  // The frame above it is still the run's.
  await expect(page.locator('[data-run-header]')).toContainText('Running');
});

test('[run-history] there is no empty state: History always holds at least the Started event, so the log has a row to read', async ({
  page,
}) => {
  await wide(page);
  await openHistory(page, { status: 'running', bare: true });
  await expect(eventRow(page, '1')).toContainText('Workflow execution started');
  await expect(page.locator('.cinder-empty-state')).toHaveCount(0);
});

test('[run-history] the event log and the timeline are two lenses on the same events, and the choice is in the address', async ({
  page,
}) => {
  await wide(page);
  await openHistory(page, rich);
  await expect(page.getByRole('table')).toBeVisible();
  await expect(page.locator('[data-frontier]')).toHaveCount(0);
  await page.getByRole('radio', { name: 'Timeline' }).click();
  await expect(page).toHaveURL(/lens=timeline/);
  await expect(page.locator('[data-frontier]')).toBeVisible();
  await expect(page.getByRole('table')).toHaveCount(0);
  // Signals and markers have no duration, so the timeline draws them as ticks that open their event.
  const signal = eventIdOf(rich, 'workflow-execution-signaled');
  await page
    .getByRole('button', { name: new RegExp(`event ${signal}$`) })
    .click();
  await page.getByRole('button', { name: `Open event #${signal}` }).click();
  await expect(detail(page)).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`event=${signal}`));
  // A link to the timeline opens it.
  await openHistory(page, rich, { query: '?lens=timeline' });
  await expect(page.locator('[data-frontier]')).toBeVisible();
});

test('[run-history] kind badges are neutral in every state, and only the outcome of an event tints its type', async ({
  page,
}) => {
  await wide(page);
  const kinds = [
    'Workflow',
    'Activity',
    'Timer',
    'Child',
    'Message',
    'SDK',
    'Task',
  ];
  for (const scenario of [
    rich,
    scenarios.failed,
    scenarios.terminated,
    richOpen,
  ]) {
    await openHistory(page, scenario);
    await expect(eventRow(page, '1')).toBeVisible();
    const badges = await history(page)
      .locator('.cinder-badge')
      .evaluateAll((nodes) =>
        nodes.map((node) => ({
          text: node.textContent?.trim() ?? '',
          variant: node.getAttribute('data-cinder-variant'),
        })),
      );
    const kindBadges = badges.filter((badge) => kinds.includes(badge.text));
    expect(kindBadges.length).toBeGreaterThan(3);
    for (const badge of kindBadges)
      expect(badge.variant, badge.text).toBe('neutral');
    // Every kind the run has is drawn, Child included.
    if (scenario === rich) {
      for (const kind of kinds)
        expect(kindBadges.map((badge) => badge.text)).toContain(kind);
    }
    // What is left is an outcome, which is never neutral.
    for (const badge of badges.filter((one) => !kinds.includes(one.text)))
      expect(['danger', 'warning', 'success'], badge.text).toContain(
        badge.variant,
      );
  }
});

test('[run-history] an outcome tints the type of the event that carries it: failed is danger, terminated is warning, completed is success', async ({
  page,
}) => {
  await wide(page);
  const variantOf = async (text: string) =>
    history(page)
      .locator('.cinder-badge', { hasText: new RegExp(`^${text}$`) })
      .first()
      .getAttribute('data-cinder-variant');
  await openHistory(page, scenarios.failed);
  await expect(eventRow(page, '1')).toBeVisible();
  expect(await variantOf('Activity task failed')).toBe('danger');
  expect(await variantOf('Workflow execution failed')).toBe('danger');
  await openHistory(page, scenarios.terminated);
  await expect(eventRow(page, '1')).toBeVisible();
  expect(await variantOf('Workflow execution terminated')).toBe('warning');
  await openHistory(page, scenarios.completed);
  await expect(eventRow(page, '1')).toBeVisible();
  expect(await variantOf('Workflow execution completed')).toBe('success');
  // An event with no outcome is plain text in its row.
  await expect(
    history(page).locator('.cinder-badge', {
      hasText: /^Activity task completed$/,
    }),
  ).toHaveCount(0);
});

test('[run-history] choosing an event opens it beside the log with its raw payload, and the choice is the row that stays marked', async ({
  page,
}) => {
  await wide(page);
  await openHistory(page, rich);
  const signal = eventIdOf(rich, 'workflow-execution-signaled');
  await eventRow(page, signal).click();
  await expect(detail(page)).toBeVisible();
  await expect(detail(page)).toContainText('Raw event');
  await expect(detail(page)).toContainText('Signal name');
  await expect(detail(page)).toContainText('approve');
  await expect(page).toHaveURL(new RegExp(`event=${signal}`));
  await expect(eventRow(page, signal)).toHaveAttribute('aria-current', 'true');
  // The list is whole beside it: another row can be chosen, and the first is no longer marked.
  const marker = eventIdOf(rich, 'marker-recorded');
  await eventRow(page, marker).click();
  await expect(detail(page)).toContainText('Version');
  await expect(eventRow(page, signal)).not.toHaveAttribute(
    'aria-current',
    'true',
  );
  // It closes with its X, and the address forgets it.
  await detail(page).getByRole('button', { name: 'Close event' }).click();
  await expect(detail(page)).toHaveCount(0);
  await expect(page).not.toHaveURL(/event=/);
});

test('[run-history] a child workflow event links to the child, and its workflow ID is monospace', async ({
  page,
}) => {
  await wide(page);
  const started = eventIdOf(rich, 'child-workflow-execution-started');
  await openHistory(page, rich, { query: `?event=${started}` });
  const link = detail(page).getByRole('link', { name: /Child workflow/ });
  await expect(link).toHaveAttribute(
    'href',
    runPath('a1b2c3d4-0000-4000-8000-0000000000aa', 'invoice-9'),
  );
  // A child's summary is its workflow ID, which the link row says, so the panel does not say it twice.
  await expect(detail(page).getByText('Summary', { exact: true })).toHaveCount(
    0,
  );
  const id = await fontFamilies(
    page,
    '#event-detail code:text-is("invoice-9")',
  );
  expect(id.family).toBe(id.monospace);
  // The log marks the row and says its number there, so the title does not say it again; the
  // timeline has no row, so its title does, and sets it in monospace.
  await expect(page.locator('#event-detail-title code')).toHaveCount(0);
  await openHistory(page, rich, { query: `?lens=timeline&event=${started}` });
  const number = await fontFamilies(page, '#event-detail-title code');
  expect(number.family).toBe(number.monospace);
  await expect(page.locator('#event-detail-title')).toContainText(
    `#${started}`,
  );
  // A child that has not started has no run yet, so its link goes to the workflow's chain.
  const initiated = eventIdOf(rich, 'start-child-workflow-execution-initiated');
  await openHistory(page, rich, { query: `?event=${initiated}` });
  await expect(
    detail(page).getByRole('link', { name: /Child workflow/ }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/workflows/invoice-9',
  );
});

test('[run-history] identifiers in a row are monospace and say what they are in the same row: activity names, timer ids and signal names', async ({
  page,
}) => {
  await wide(page);
  await openHistory(page, rich);
  for (const [type, name] of [
    ['activity-task-scheduled', 'reserveStock'],
    ['timer-started', 'cooldown'],
    ['workflow-execution-signaled', 'approve'],
  ] as const) {
    const code = eventRow(page, eventIdOf(rich, type)).locator('code', {
      hasText: name,
    });
    await expect(code).toBeVisible();
    const family = await code.evaluate((node) => ({
      family: getComputedStyle(node).fontFamily,
      monospace: getComputedStyle(document.documentElement)
        .getPropertyValue('--cinder-font-mono')
        .trim(),
    }));
    expect(family.family).toBe(family.monospace);
  }
});

test('[run-history] ?event= selects the event and scrolls the log and the event into view, whatever page of History it is on', async ({
  page,
}) => {
  await wide(page);
  const wanted = '150';
  expect(eventCount(long)).toBeGreaterThan(Number(wanted));
  await openHistory(page, long, { query: `?event=${wanted}` });
  await expect(detail(page)).toBeVisible();
  const row = eventRow(page, wanted);
  await expect(row).toHaveAttribute('aria-current', 'true');
  await expect(row).toBeInViewport();
  await expect(detail(page)).toBeInViewport();
});

test('[run-history] ?event= for an event past the first page reads on until it finds it', async ({
  page,
}) => {
  await wide(page);
  const { stub } = await openHistory(
    page,
    { ...long, pageSize: 50 },
    { query: '?event=120' },
  );
  await expect(detail(page)).toBeVisible();
  await expect(eventRow(page, '120')).toHaveAttribute('aria-current', 'true');
  const pages = stub.calls.filter((call) => call.operation === 'history.page');
  expect(pages.length).toBeGreaterThan(2);
});

test('[run-history] an event that is not in the History says so and opens nothing', async ({
  page,
}) => {
  await wide(page);
  await openHistory(page, scenarios.completed, { query: '?event=9999' });
  await expect(
    page.locator('.cinder-callout', { hasText: 'not in this History' }),
  ).toBeVisible();
  await expect(detail(page)).toHaveCount(0);
});

test('[run-history] a link to a workflow task shows it even when tasks are folded away', async ({
  page,
}) => {
  await wide(page);
  await openHistory(page, scenarios.completed);
  const tasks = page.getByRole('switch', { name: 'Workflow tasks' });
  await expect(tasks).toBeChecked();
  const total = eventCount(scenarios.completed);
  await tasks.click();
  await expect(history(page)).toContainText(/\d+ of \d+ events/);
  await expect(eventRow(page, '2')).toHaveCount(0);
  await openHistory(page, scenarios.completed, { query: '?event=2' });
  await expect(eventRow(page, '2')).toBeVisible();
  await expect(
    page.getByRole('switch', { name: 'Workflow tasks' }),
  ).toBeChecked();
  await expect(history(page)).toContainText(`${total} events`);
});

test('[run-history] the connection says closed for a closed run and that it is not following for an open run with a missing page, in different words, and an open run that is followed says it is following', async ({
  page,
}) => {
  await wide(page);
  await openHistory(page, scenarios.completed);
  await expect(page.getByText(/^Closed after /)).toBeVisible();
  await expect(page.getByText('Following new events')).toHaveCount(0);
  await openHistory(page, scenarios.open);
  await expect(page.getByText('Following new events')).toBeVisible();
  await expect(page.getByText(/^Closed after /)).toHaveCount(0);
  // A gap in a closed run is the callout's and the log's to say; the connection line says the run
  // closed, which stays true, and not that anything stopped following.
  await openHistory(page, { status: 'completed', omit: [4] });
  await expect(page.getByText(/^Closed after /)).toBeVisible();
  await expect(page.getByText('Not following new events')).toHaveCount(0);
  await openHistory(page, { status: 'running', omit: [4] });
  await expect(page.getByText('Not following new events')).toBeVisible();
  await expect(
    page.locator('[data-cinder-status="out-of-date"]', {
      hasText: 'Not following new events',
    }),
  ).toBeVisible();
  await expect(page.getByText(/^Closed after /)).toHaveCount(0);
});

test('[run-history] a run that closes while it is followed says it closed', async ({
  page,
}) => {
  await wide(page);
  const { stub } = await openHistory(page, scenarios.open);
  await expect(page.getByText('Following new events')).toBeVisible();
  stub.follow.close();
  await expect(page.getByText('The run has closed')).toBeVisible();
  await expect(page.getByText('Following new events')).toHaveCount(0);
});

test('[run-history] a follow that fails stops with the failure said as a sentence with its code after it, and the log keeps what it read', async ({
  page,
}) => {
  await wide(page);
  await openHistory(page, scenarios.open, {
    handlers: {
      'history.follow': async () => ({
        error: {
          code: 'UNAVAILABLE',
          message: 'The server stopped answering.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      }),
    },
  });
  const failure = page.locator('.cinder-callout', {
    hasText: 'New events are no longer followed',
  });
  await expect(failure).toContainText('The server stopped answering.');
  await expect(
    failure.locator('[data-error-code="UNAVAILABLE"]'),
  ).toBeVisible();
  await expect(eventRow(page, '1')).toBeVisible();
});

test('[run-history] a phone reads the log as a list: one line for the event and its type, one for its time and what it is about, and a tap opens the event as a sheet', async ({
  page,
}) => {
  await phone(page);
  await openHistory(page, rich);
  await expect(page.getByRole('table')).toHaveCount(0);
  const signal = eventIdOf(rich, 'workflow-execution-signaled');
  const row = eventRow(page, signal);
  await expect(row).toContainText('Workflow signaled');
  await expect(row).toContainText('approve');
  await row.click();
  await expect(detail(page)).toBeVisible();
  await expect(detail(page)).toContainText('Raw event');
  await expect(detail(page)).toBeInViewport();
});

test('[run-history] a run that has more events than a page ends in a footer that reads on, and says how many it has read of how many', async ({
  page,
}) => {
  await wide(page);
  const { stub } = await openHistory(page, { ...long, pageSize: 50 });
  await expect(eventRow(page, '50')).toBeVisible();
  const footer = page.locator('.cinder-load-more');
  await expect(footer).toContainText(`of ${eventCount(long)}`);
  await footer.getByRole('button').click();
  await expect(eventRow(page, '100')).toBeVisible();
  expect(
    stub.calls.filter((call) => call.operation === 'history.page').length,
  ).toBeGreaterThan(1);
});

test('[run-history] the History tab reads only the History: no attached-activity request and no codec', async ({
  page,
}) => {
  const { requests } = await openHistory(page, rich);
  await expect(eventRow(page, '1')).toBeVisible();
  const operations = new Set(requests.map((request) => request.operation));
  for (const operation of operations) {
    expect(operation).not.toMatch(/^attached-activity\./);
    expect(operation).not.toMatch(/^payload\./);
  }
});

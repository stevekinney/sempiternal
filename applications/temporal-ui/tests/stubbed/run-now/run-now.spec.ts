import { expect, test, type Locator, type Page } from '@playwright/test';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import {
  asked,
  fontFamilies,
  openRun,
} from '../../fixtures/run-now/open-run.ts';
import {
  nextRunId,
  resetRunId,
  runId,
  runPath,
  scenarios,
  workflowId,
  type RunScenario,
} from '../../fixtures/run-now/run-stubs.ts';

const history = `${runPath()}/history`;

test('[run-now] has no layout problems on the run route', async ({ page }) => {
  for (const scenario of [
    scenarios.open,
    scenarios.noWorker,
    scenarios.completed,
    scenarios.failed,
  ]) {
    await openRun(page, scenario);
    await expect(page.locator('[data-frontier]')).toBeVisible();
    await assertNoOverlap(page);
  }
});

/**
 * The run's facts: in the rail from 1100px, and in the closed "Run details" disclosure below it,
 * opened here so a spec reads them the way a person does.
 */
async function facts(page: Page): Promise<Locator> {
  const wide = (page.viewportSize()?.width ?? 0) > 1100;
  if (wide) return page.locator('[data-run-details="rail"]');
  const disclosure = page.locator('[data-run-details="disclosure"]');
  const trigger = disclosure.getByRole('button', { name: 'Run details' });
  if ((await trigger.getAttribute('aria-expanded')) !== 'true')
    await trigger.click();
  return disclosure;
}

const headline = (page: Page) => page.locator('.cinder-spotlight');

test('[run-now] an open run says what it is waiting on once, in the headline, with the activity name in monospace', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  await expect(headline(page)).toHaveText(
    'Waiting on activity chargeCard and 1 more',
  );
  const name = await fontFamilies(page, '.cinder-spotlight__value code');
  expect(name.family).toBe(name.monospace);
  // The pending list names each item, its state and its attempt out of what the policy allows.
  const pending = page.getByRole('heading', {
    name: 'What the server reports as pending',
  });
  await expect(pending).toBeVisible();
  const list = page.locator('[data-shape-block="pending"]');
  await expect(list).toContainText('Activity chargeCard');
  await expect(list).toContainText('started, attempt 2 of 5');
  await expect(list).toContainText('Timer cooldown');
  await expect(list).toContainText('waiting to fire');
  // The status is not said again in an eyebrow above the headline.
  await expect(
    page.locator('[data-run-body]').getByText('Running', { exact: true }),
  ).toHaveCount(0);
});

test('[run-now] pending work observed: each item links to the event that opened it, and the last three events it cites link to the History', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  const list = page.locator('[data-shape-block="pending"]');
  await expect(
    list.getByRole('link', { name: /Activity chargeCard/ }),
  ).toHaveAttribute('href', `${history}?event=11`);
  const cited = page.locator('[data-shape-block="events"]');
  await expect(cited.getByRole('link')).toHaveCount(4);
  await expect(
    cited.getByRole('link', { name: /Timer started/ }),
  ).toHaveAttribute('href', `${history}?event=12`);
  await expect(
    cited.getByRole('link', { name: 'View the whole History' }),
  ).toHaveAttribute('href', history);
  // Where the observation came from is one caption, and operation ids are out of the body copy.
  await expect(page.locator('[data-shape-block="source"]')).toContainText(
    'workflow.explain at +2.35 s, History read in full',
  );
});

test('[run-now] blocker unknown: nothing pending was reported, said once under the headline', async ({
  page,
}) => {
  await openRun(page, { status: 'running', blocker: 'unknown' });
  await expect(headline(page)).toContainText(
    'The observations leave the blocker unknown',
  );
  await expect(
    page.getByText(/cannot say what the run is waiting for/),
  ).toHaveCount(1);
  await expect(
    page.getByText(/Describe lists no pending Workflow Task/),
  ).toBeVisible();
});

test('[run-now] partial history over the limit: the headline carries one caveat that names the limit', async ({
  page,
}) => {
  await openRun(page, { status: 'running', historyReading: 'limit' });
  await expect(headline(page)).toContainText(
    'The read stopped at its event limit',
  );
  await expect(page.getByText('This may be missing something.')).toHaveCount(1);
  await expect(page.locator('[data-shape-block="source"]')).toContainText(
    'History read to Event 16',
  );
});

test('[run-now] partial history with a gap: the headline carries one caveat that names the gap', async ({
  page,
}) => {
  await openRun(page, { status: 'running', historyReading: 'gap' });
  await expect(headline(page)).toContainText(
    'A page of History was missing between two pages that were read.',
  );
  await expect(page.getByText('This may be missing something.')).toHaveCount(1);
});

test('[run-now] history and queue unavailable: the page says it rests on Describe alone and the queue is Unavailable with its code, never zero', async ({
  page,
}) => {
  await openRun(page, {
    status: 'running',
    historyReading: 'unavailable',
    workers: 'unreadable',
  });
  await expect(headline(page)).toContainText(
    'The server did not answer, so this rests on Describe alone.',
  );
  const rail = await facts(page);
  await expect(rail.getByText('Unavailable: UNAVAILABLE')).toBeVisible();
  await expect(rail.getByText('Recent pollers')).toHaveCount(0);
  // An unavailable queue is not "no worker": there is no warning, and the stack trace is still offered.
  await expect(page.getByText(/No worker polls/)).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Read the standard stack trace' }),
  ).toBeEnabled();
});

test('[run-now] workflow paused: the headline says the run is paused and the page links to resume it from Actions', async ({
  page,
}) => {
  await openRun(page, scenarios.paused);
  await expect(headline(page)).toHaveText('This run is paused');
  await expect(
    page.getByText(
      'Temporal schedules no new Workflow Tasks while a run is paused',
    ),
  ).toBeVisible();
  await expect(
    page.getByRole('link', { name: 'Resume it from Actions' }),
  ).toHaveAttribute('href', `${runPath()}/actions?action=pause`);
  await expect(page.locator('[data-run-header]')).toContainText('Paused');
});

test('[run-now] no worker polls the queue: one warning under the headline with a link to diagnose the queue, and the stack trace button is disabled with its reason', async ({
  page,
}) => {
  const { stub } = await openRun(page, scenarios.noWorker);
  const warning = page.locator('[data-shape-block="headline"] .cinder-callout');
  await expect(warning).toHaveCount(1);
  await expect(warning).toContainText(
    'No worker polls orders, so nothing here will progress.',
  );
  await expect(
    warning.getByRole('link', { name: 'Diagnose this queue' }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/task-queues/orders/workflow',
  );
  // The worker situation is said once. The kit's presence callout is not drawn.
  await expect(page.locator('[data-worker-presence]')).toHaveCount(0);
  await expect(
    page.getByText(/No worker is polling the orders task queue/),
  ).toHaveCount(0);
  const button = page.getByRole('button', {
    name: 'Read the standard stack trace',
  });
  await expect(button).toBeDisabled();
  await expect(
    page.getByText('A Query needs a worker to answer it.'),
  ).toBeVisible();
  expect(asked(stub, 'workflow.stack-trace')).toHaveLength(0);
});

const closedCases: {
  scenario: RunScenario;
  headline: string;
  rows: [string, string | RegExp][];
  absent?: string[];
}[] = [
  {
    scenario: scenarios.completed,
    headline: 'Completed after 2.2 s',
    rows: [
      ['Closing event', 'Event 19'],
      ['Result', 'One encoded payload'],
    ],
    absent: ['Failure', 'Retry state', 'Continued into', 'Reason given'],
  },
  {
    scenario: scenarios.failed,
    headline: 'Failed after 2.2 s',
    rows: [
      ['Closing event', 'Event 19'],
      ['Retry state', 'retry-policy-not-set'],
    ],
    absent: ['Result', 'Reason given'],
  },
  {
    scenario: { status: 'timed-out' },
    headline: 'Timed out after 2.2 s',
    rows: [['Retry state', 'timeout']],
    absent: ['Failure', 'Result'],
  },
  {
    scenario: { status: 'canceled' },
    headline: 'Canceled after 2.2 s',
    rows: [['Closing event', 'Event 19']],
    absent: ['Failure', 'Result', 'Retry state', 'Reason given'],
  },
  {
    scenario: scenarios.terminated,
    headline: 'Terminated after 2.2 s',
    rows: [['Reason given', 'Stopped by an operator']],
    absent: ['Failure', 'Result', 'Retry state'],
  },
  {
    scenario: scenarios.continuedAsNew,
    headline: 'Continued as new after 2.2 s',
    rows: [['Continued into', '…000002']],
    absent: ['Failure', 'Result', 'Retry state'],
  },
];

for (const { scenario, headline: text, rows, absent = [] } of closedCases) {
  test(`[run-now] a ${scenario.status} run shows how it ended: ${rows.map(([term]) => term).join(', ')}`, async ({
    page,
  }) => {
    await openRun(page, scenario);
    const result = page.locator('[data-closed-result]');
    await expect(result.locator('.cinder-spotlight')).toContainText(text);
    for (const [term, value] of rows) {
      const row = result
        .locator('.cinder-description-list__row', { hasText: term })
        .first();
      await expect(row).toContainText(value);
    }
    for (const term of absent)
      await expect(
        result.locator('.cinder-description-list__row', { hasText: term }),
      ).toHaveCount(0);
    // The caveat about what a result can say is said once, in the reading notes, not repeated.
    await expect(
      page.getByText('It says what closed the run, not why it happened.'),
    ).toHaveCount(0);
    await result
      .getByRole('button', { name: 'How to read this result' })
      .click();
    await expect(
      page.getByText('It says what closed the run, not why it happened.'),
    ).toHaveCount(1);
  });
}

test('[run-now] a closed result links its closing event, its failure and its payloads', async ({
  page,
}) => {
  await openRun(page, scenarios.failed);
  const result = page.locator('[data-closed-result]');
  await expect(
    result.getByRole('link', { name: /Closing event/ }),
  ).toHaveAttribute('href', `${history}?event=19`);
  await expect(
    result.getByRole('link', { name: 'See the failure' }),
  ).toHaveAttribute('href', `${runPath()}/failure`);
  await openRun(page, scenarios.completed);
  await expect(
    page.locator('[data-closed-result]').getByRole('link', { name: /Result/ }),
  ).toHaveAttribute('href', `${runPath()}/payloads`);
});

test('[run-now] a run that continued as new links the run it continued into, and following successor runs reads the result with followRuns and says where the chain stopped', async ({
  page,
}) => {
  const { stub } = await openRun(page, {
    status: 'continued-as-new',
    followedTo: { status: 'completed' },
  });
  const result = page.locator('[data-closed-result]');
  await expect(
    result.getByRole('link', { name: /Continued into/ }),
  ).toHaveAttribute('href', runPath(nextRunId));
  await expect(
    result.getByText(
      'Without following, the result is the run it continued into',
    ),
  ).toBeVisible();
  const reads = () => asked(stub, 'workflow.result');
  expect(reads()).toHaveLength(1);
  expect(reads()[0]?.input).toEqual({
    execution: {
      kind: 'workflow-execution',
      connectionId: 'local',
      namespace: 'default',
      workflowId,
      runId,
    },
    followRuns: false,
  });
  await result.getByRole('switch', { name: 'Follow successor runs' }).click();
  await expect.poll(() => reads().length).toBe(2);
  expect(reads()[1]?.input).toMatchObject({ followRuns: true });
  const stopped = result.locator('.cinder-callout', {
    hasText: 'Followed the chain to its end',
  });
  await expect(stopped).toContainText(
    'It stopped at run …000002, which ended Completed.',
  );
  await expect(stopped.getByRole('link')).toHaveAttribute(
    'href',
    runPath(nextRunId),
  );
});

test('[run-now] a run that was reset names the run that carries on from it and links to it', async ({
  page,
}) => {
  await openRun(page, {
    status: 'terminated',
    resetRunId,
    terminatedReason: 'Reset by an operator',
  });
  const note = page.locator('.cinder-callout', {
    hasText: 'This run was reset',
  });
  await expect(note).toContainText('carries on from it');
  await expect(note.getByRole('link')).toHaveAttribute(
    'href',
    runPath(resetRunId),
  );
  // A run that was not reset says nothing of the kind.
  await openRun(page, scenarios.terminated);
  await expect(page.getByText('This run was reset')).toHaveCount(0);
});

test('[run-now] a History gap is shown, not hidden: the chart says work between the events either side may be missing', async ({
  page,
}) => {
  await openRun(page, { status: 'running', omit: [6, 7] });
  const gap = page.locator('.cinder-callout', { hasText: 'History has a gap' });
  await expect(gap).toBeVisible();
  await expect(gap).toContainText('may be missing work');
  // Following stops at a gap rather than reading on over it.
  await expect(page.getByText('Following new events')).toHaveCount(0);
});

test('[run-now] an open run follows new events: a Signal recorded after the page loaded appears among the events it cites, and the page says it is following', async ({
  page,
}) => {
  const { stub } = await openRun(page, scenarios.open);
  await expect(page.getByText('Following new events')).toBeVisible();
  const cited = page.locator('[data-shape-block="events"]');
  await expect(cited).not.toContainText('Workflow execution signaled');
  stub.follow.push('workflow-execution-signaled', { signalName: 'finish' });
  await expect(cited).toContainText('Workflow execution signaled');
  // The reading is refreshed when a new event lands, so the explanation is the one the server just gave.
  await expect
    .poll(() => asked(stub, 'workflow.explain').length)
    .toBeGreaterThan(1);
});

test('[run-now] a follow that fails stops with the failure said as a sentence with its code after it, and the page keeps what it read', async ({
  page,
}) => {
  await openRun(page, scenarios.open, {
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
  await expect(page.getByText('Following new events')).toHaveCount(0);
  await expect(headline(page)).toContainText('Waiting on activity chargeCard');
  await expect(page.locator('[data-frontier]')).toBeVisible();
});

test('[run-now] a stream that ends stops the page saying it is following new events', async ({
  page,
}) => {
  const { stub } = await openRun(page, scenarios.open);
  await expect(page.getByText('Following new events')).toBeVisible();
  stub.follow.close();
  await expect(page.getByText('Following new events')).toHaveCount(0);
});

test('[run-now] a closed run is not followed and is not explained, and an open run does not wait for a result', async ({
  page,
}) => {
  const closed = await openRun(page, scenarios.completed);
  await expect(page.locator('[data-closed-result]')).toBeVisible();
  expect(asked(closed.stub, 'history.follow')).toHaveLength(0);
  expect(asked(closed.stub, 'workflow.explain')).toHaveLength(0);
  expect(asked(closed.stub, 'workflow.result')).toHaveLength(1);
  const open = await openRun(page, scenarios.open);
  await expect(headline(page)).toBeVisible();
  expect(asked(open.stub, 'workflow.result')).toHaveLength(0);
  expect(asked(open.stub, 'workflow.stack-trace')).toHaveLength(0);
});

test('[run-now] the chart marks Now across an open run, and draws no marker for a closed one', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  const chart = page.locator('[data-frontier]');
  await expect(chart.locator('path.now')).toHaveCount(1);
  await expect(chart.getByText('Now', { exact: true })).toBeVisible();
  await expect(chart.getByRole('list', { name: 'Legend' })).toContainText(
    'Activity',
  );
  await expect(chart.getByRole('list', { name: 'Legend' })).toContainText(
    'Timer',
  );
  await expect(chart.getByRole('list', { name: 'Legend' })).toContainText(
    'Waiting for a worker',
  );
  await openRun(page, scenarios.completed);
  await expect(page.locator('[data-frontier] path.now')).toHaveCount(0);
  await expect(
    page.locator('[data-frontier]').getByText('Now', { exact: true }),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-frontier]').getByRole('list', { name: 'Legend' }),
  ).toContainText('Completed');
});

test('[run-now] the chart has a text alternative and a size, and choosing a bar says what it is and links its event', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  const svg = page.locator('[data-frontier] svg');
  await expect(svg).toHaveAttribute(
    'aria-label',
    /Timeline of 3 items: activities, timers and child workflows, with a marker for now at/,
  );
  const box = await svg.boundingBox();
  expect(box?.width ?? 0).toBeGreaterThan(100);
  expect(box?.height ?? 0).toBeGreaterThan(50);
  await svg.getByRole('button', { name: /^activity chargeCard/ }).click();
  const choice = page.locator('[data-frontier-choice]');
  await expect(choice).toContainText('chargeCard');
  await expect(choice).toContainText('Activity, attempt 2');
  await expect(
    choice.getByRole('link', { name: /Open event/ }),
  ).toHaveAttribute('href', `${history}?event=11`);
});

test('[run-now] the rail says the deployment, the build and whether the run is pinned, from the description, with no example label', async ({
  page,
}) => {
  await openRun(page, {
    status: 'running',
    versioning: {
      deployment: 'orders',
      buildId: '2026.11.13',
      behavior: 'pinned',
    },
  });
  const rail = await facts(page);
  const group = rail.locator('[data-shape-block$="-versioning"]');
  await expect(group).toContainText('Deployment');
  await expect(group).toContainText('orders');
  await expect(group).toContainText('Pinned to');
  await expect(group).toContainText('2026.11.13');
  await expect(group.getByText('Override')).toHaveCount(0);
  await expect(page.getByText('Worker version, example')).toHaveCount(0);
  await openRun(page, {
    status: 'running',
    versioning: {
      deployment: 'orders',
      buildId: '2026.11.20',
      behavior: 'auto-upgrade',
    },
  });
  await expect(
    (await facts(page)).locator('[data-shape-block$="-versioning"]'),
  ).toContainText('Follows');
});

test('[run-now] an override shows as a row only when there is one, and says who set it when the description does', async ({
  page,
}) => {
  await openRun(page, {
    status: 'running',
    versioning: {
      deployment: 'orders',
      buildId: '2026.11.13',
      behavior: 'pinned',
      override: 'one-time',
      overrideBuild: '2026.11.20',
      overrideBy: 'dana@example.com',
    },
  });
  const group = (await facts(page)).locator(
    '[data-shape-block$="-versioning"]',
  );
  await expect(group.getByText('Override')).toBeVisible();
  await expect(group).toContainText(
    'Move once to 2026.11.20, set by dana@example.com',
  );
});

test('[run-now] a run that reports no worker versioning says so, and shows no build it was not told', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  const group = (await facts(page)).locator(
    '[data-shape-block$="-versioning"]',
  );
  await expect(group).toContainText('This run reports no worker versioning.');
  await expect(group.getByText('Deployment')).toHaveCount(0);
});

for (const scenario of [
  scenarios.completed,
  scenarios.failed,
  scenarios.terminated,
]) {
  test(`[run-now] a ${scenario.status} run's rail never offers to change the version`, async ({
    page,
  }) => {
    await openRun(page, {
      ...scenario,
      versioning: {
        deployment: 'orders',
        buildId: '2026.11.13',
        behavior: 'pinned',
      },
    });
    const rail = await facts(page);
    await expect(rail.getByText('Pinned to')).toBeVisible();
    await expect(
      page.getByRole('link', { name: 'Change the version' }),
    ).toHaveCount(0);
    // A closed run has no task queue group either.
    await expect(rail.getByRole('heading', { name: 'Task queue' })).toHaveCount(
      0,
    );
  });
}

test("[run-now] an open run's rail offers to change the version, and the link opens Actions on that action", async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  const rail = await facts(page);
  await expect(
    rail.getByRole('link', { name: 'Change the version' }),
  ).toHaveAttribute('href', `${runPath()}/actions?action=version`);
});

test('[run-now] the task queue facts say the backlog when something waits, and never a zero', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  let queue = (await facts(page)).locator('[data-shape-block$="-queue"]');
  await expect(queue).toContainText('Queue');
  await expect(queue).toContainText('orders');
  await expect(queue).toContainText('Recent pollers');
  await expect(queue).toContainText('3 waiting');
  await expect(
    queue.getByRole('link', { name: 'Diagnose this queue' }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/task-queues/orders/workflow',
  );
  await openRun(page, { status: 'running', statistics: 'zero' });
  queue = (await facts(page)).locator('[data-shape-block$="-queue"]');
  await expect(queue.getByText('Backlog')).toHaveCount(0);
  await expect(queue.getByText(/^0/)).toHaveCount(0);
});

test('[run-now] a server that reports no queue statistics says backlog unreported, and one that fails says Unavailable with its code', async ({
  page,
}) => {
  await openRun(page, { status: 'running', statistics: 'unreported' });
  let queue = (await facts(page)).locator('[data-shape-block$="-queue"]');
  await expect(queue).toContainText('Backlog');
  await expect(queue).toContainText('Not reported by the server');
  await openRun(page, { status: 'running', statistics: 'unavailable' });
  queue = (await facts(page)).locator('[data-shape-block$="-queue"]');
  await expect(queue).toContainText('Unavailable: UNAVAILABLE');
  await expect(queue.getByText(/^0/)).toHaveCount(0);
});

test('[run-now] the run facts say the event count once and name neither the workflow id nor the run, which the trail already names', async ({
  page,
}) => {
  await openRun(page, scenarios.open);
  const rail = await facts(page);
  await expect(rail.getByText('Events', { exact: true })).toBeVisible();
  await expect(rail.getByText('16', { exact: true })).toBeVisible();
  await expect(
    rail.getByRole('button', { name: /Copy the (workflow|run) ID/ }),
  ).toHaveCount(0);
  await expect(rail.getByText(`…${runId.slice(-6)}`)).toHaveCount(0);
  await expect(
    page
      .getByRole('navigation', { name: /breadcrumb/i })
      .getByText(`…${runId.slice(-6)}`),
  ).toBeVisible();
  await expect(page.locator('[data-shape-block="source"]')).not.toContainText(
    '16 events',
  );
});

test('[run-now] the full workflow id and the full run id are each copyable from the header, which does not say either again', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await openRun(page, scenarios.open);
  const header = page.locator('[data-run-header]');
  const copy = async (name: string) => {
    await header.getByRole('button', { name }).click();
    return page.evaluate(() => navigator.clipboard.readText());
  };
  expect(await copy('Copy the workflow ID')).toBe(workflowId);
  expect(await copy('Copy the run ID')).toBe(runId);
  // The words on the buttons name the kind, never the value.
  await expect(header).not.toContainText(runId);
});

test('[run-now] no attached-activity request is ever made, and the page offers no control for one', async ({
  page,
}) => {
  const { stub } = await openRun(page, scenarios.open);
  await expect(
    page.getByRole('button', { name: /pause|resume|reset|update options/i }),
  ).toHaveCount(0);
  expect(
    stub.calls.filter((call) =>
      call.operation.startsWith('attached-activity.'),
    ),
  ).toHaveLength(0);
});

test('[run-now] a pending Nexus operation is described by the event that scheduled it and its state is shown, and a run with none makes no such request', async ({
  page,
}) => {
  const { stub } = await openRun(page, {
    status: 'running',
    blocker: 'nexus',
    nexusState: 'backing-off',
  });
  await expect
    .poll(() => asked(stub, 'attached-nexus.describe').length)
    .toBe(1);
  expect(asked(stub, 'attached-nexus.describe')[0]?.input).toEqual({
    execution: {
      kind: 'workflow-execution',
      connectionId: 'local',
      namespace: 'default',
      workflowId,
      runId,
    },
    scheduledEventId: '11',
  });
  const item = page.locator('[data-shape-block="pending"]');
  await expect(item).toContainText('Nexus operation');
  await expect(item).toContainText('backing off');
  await expect(item).toContainText(
    'Last attempt: The endpoint did not answer.',
  );
  const none = await openRun(page, scenarios.open);
  await expect(headline(page)).toBeVisible();
  expect(asked(none.stub, 'attached-nexus.describe')).toHaveLength(0);
});

test('[run-now] the stack trace is a Query asked only when the button is pressed, and the standard trace reads as text from the worker', async ({
  page,
}) => {
  const { stub } = await openRun(page, scenarios.open);
  expect(asked(stub, 'workflow.stack-trace')).toHaveLength(0);
  await page
    .getByRole('button', { name: 'Read the standard stack trace' })
    .click();
  await expect(page.locator('[data-stack-trace]')).toContainText(
    'at awaitActivity (workflow/order.ts:48:12)',
  );
  await expect(page.locator('[data-stack-trace]')).toContainText(
    'Query __stack_trace, answered by a worker.',
  );
  expect(asked(stub, 'workflow.stack-trace')).toHaveLength(1);
  expect(asked(stub, 'workflow.stack-trace')[0]?.input).toEqual({
    execution: {
      kind: 'workflow-execution',
      connectionId: 'local',
      namespace: 'default',
      workflowId,
      runId,
    },
    mode: 'standard',
  });
});

test('[run-now] a worker that rejects the enhanced stack trace is shown as its refusal, and the standard trace may still work', async ({
  page,
}) => {
  const { stub } = await openRun(page, {
    status: 'running',
    stackTrace: {
      fails: 'INVALID_INPUT',
      message: 'The worker does not support the query __enhanced_stack_trace.',
    },
  });
  await page.getByRole('radio', { name: 'Enhanced' }).click();
  await page
    .getByRole('button', { name: 'Read the enhanced stack trace' })
    .click();
  const outcome = page.locator('[data-stack-trace]');
  await expect(outcome).toContainText(
    'The enhanced stack trace could not be read',
  );
  await expect(outcome).toContainText(
    'The worker does not support the query __enhanced_stack_trace.',
  );
  await expect(outcome).toContainText(
    'The standard stack trace may still work.',
  );
  expect(asked(stub, 'workflow.stack-trace')[0]?.input).toMatchObject({
    mode: 'enhanced',
  });
});

test("[run-now] a status that does not take a Query is the server's refusal, not an answer from a worker", async ({
  page,
}) => {
  await openRun(page, { status: 'running', stackTrace: { rejected: true } });
  await page
    .getByRole('button', { name: 'Read the standard stack trace' })
    .click();
  await expect(page.locator('[data-stack-trace]')).toContainText(
    'The server rejected the standard stack trace',
  );
});

test('[run-now] controls that cannot be used say why: a stack trace the connection may not run reads as a refusal of access', async ({
  page,
}) => {
  await openRun(page, {
    status: 'running',
    stackTrace: { fails: 'FORBIDDEN', message: 'Not allowed.' },
  });
  await page
    .getByRole('button', { name: 'Read the standard stack trace' })
    .click();
  await expect(
    page.locator('[data-stack-trace] [data-read-failure="FORBIDDEN"]'),
  ).toBeVisible();
});

test('[run-now] a run the server does not know is a read that failed, said as a sentence with its code after it, and the frame stays', async ({
  page,
}) => {
  await openRun(
    page,
    { status: 'running', describeFails: 'NOT_FOUND' },
    { unread: true },
  );
  const failure = page.locator('[data-read-failure="NOT_FOUND"]');
  await expect(failure).toContainText('The run could not be read');
  await expect(failure).toContainText('Workflow execution not found.');
  await expect(failure.locator('[data-error-code="NOT_FOUND"]')).toBeVisible();
  // A thing that is not there is not read again.
  await expect(failure.getByRole('button', { name: 'Read again' })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole('navigation', { name: 'Run sections' }),
  ).toBeVisible();
  // The run has no type to name, so the title says what the page is, not another identifier.
  await expect(
    page.getByRole('heading', { level: 1, name: 'Run', exact: true }),
  ).toBeVisible();
});

test('[run-now] a run that cannot be explained still shows its chart, its facts and what failed, and no worker warning', async ({
  page,
}) => {
  await openRun(page, { status: 'running', explainFails: 'UNAVAILABLE' });
  await expect(
    page.getByText('What the run is waiting on could not be read'),
  ).toBeVisible();
  await expect(page.locator('[data-frontier]')).toBeVisible();
  await expect(page.getByText(/No worker polls/)).toHaveCount(0);
  await expect(page.locator('[data-run-header]')).toContainText('Running');
});

test('[run-now] there is no empty state: a run always has its Started event, so something is open or recorded', async ({
  page,
}) => {
  for (const scenario of [scenarios.open, scenarios.completed]) {
    await openRun(page, scenario);
    await expect(page.locator('[data-state-gate="empty"]')).toHaveCount(0);
    await expect(page.getByText(/^No (events|activity)/)).toHaveCount(0);
    await expect(page.locator('[data-frontier]')).toBeVisible();
  }
});

test('[run-now] a failed run leads with why it failed: the message and the failing step sit under the headline, above the facts, in the danger tone', async ({
  page,
}) => {
  await openRun(page, scenarios.failed);
  const result = page.locator('[data-closed-result]');
  const callout = result.locator('[data-failure-callout]');
  await expect(callout).toHaveAttribute('data-cinder-variant', 'danger');
  await expect(callout).toContainText('Card declined');
  await expect(callout).toContainText('It failed in activity chargeCard');
  const box = async (locator: Locator) =>
    (await locator.boundingBox()) ?? { y: 0, height: 0 };
  const heading = await box(result.locator('.cinder-spotlight'));
  const reason = await box(callout);
  const firstFact = await box(
    result.locator('.cinder-description-list__row').first(),
  );
  expect(reason.y).toBeGreaterThanOrEqual(heading.y + heading.height);
  expect(firstFact.y).toBeGreaterThanOrEqual(reason.y + reason.height);
  // The message is said once: it is not a row as well.
  await expect(
    result.locator('.cinder-description-list__row', { hasText: 'Failure' }),
  ).toHaveCount(0);
  // The facts sit in a container of their own, as the open run's lists do.
  await expect(
    result.locator('.cinder-card', {
      has: page.locator('.cinder-description-list'),
    }),
  ).toHaveCount(1);
  // A run that did not fail has no such callout.
  await openRun(page, scenarios.completed);
  await expect(page.locator('[data-failure-callout]')).toHaveCount(0);
});

test('[run-now] the facts of a closed run take one inset from their card, and a label sits on the line of its value, not between the value and its note', async ({
  page,
}) => {
  // Wide enough that a label and its value share a line: on a phone the list stacks them.
  await page.setViewportSize({ width: 1280, height: 900 });
  await openRun(page, scenarios.failed);
  const result = page.locator('[data-closed-result]');
  const list = result.locator('.cinder-description-list');
  const box = async (locator: Locator) =>
    (await locator.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 };
  const card = await box(
    result.locator('.cinder-card', {
      has: page.locator('.cinder-description-list'),
    }),
  );
  const firstTerm = await box(list.locator('dt').first());
  const side = firstTerm.x - card.x;
  expect(side).toBeGreaterThanOrEqual(16);
  // The card's own padding on top of the rows' would put more above the first label than beside it.
  // A few pixels of slack, because the rows align on the baseline.
  expect(firstTerm.y - card.y).toBeLessThanOrEqual(side + 4);
  const retry = list.locator('.cinder-description-list__row', {
    hasText: 'Retry state',
  });
  const term = await box(retry.locator('dt'));
  const value = await box(retry.locator('code'));
  expect(
    Math.abs(term.y + term.height / 2 - (value.y + value.height / 2)),
  ).toBeLessThanOrEqual(4);
});

test('[run-now] a run that continued as new offers its successor as the main action, and the follow toggle sits in a container with its explanation', async ({
  page,
}) => {
  await openRun(page, scenarios.continuedAsNew);
  const result = page.locator('[data-closed-result]');
  await expect(
    result.getByRole('link', { name: 'Open the run it continued into' }),
  ).toHaveAttribute('href', runPath(nextRunId));
  await expect(
    result.locator('.cinder-card', {
      has: page.getByRole('switch', { name: 'Follow successor runs' }),
    }),
  ).toHaveCount(1);
});

test('[run-now] a Workflow Task that no worker will take is not described as a worker deciding, and a run no worker polls does not follow with a green dot', async ({
  page,
}) => {
  await openRun(page, {
    status: 'running',
    blocker: 'workflow-task',
    workers: 'none',
  });
  await expect(headline(page)).toHaveText('Waiting for a worker');
  await expect(page.getByText('The worker is deciding')).toHaveCount(0);
  // The run is still followed (a Signal can still arrive), but the dot is not the green of a run that is fine.
  const dot = page.locator('.following .cinder-status-dot');
  await expect(dot).toHaveAttribute('data-cinder-status', 'neutral');
  await expect(dot).toContainText('Following new events');
  await openRun(page, { status: 'running', blocker: 'workflow-task' });
  await expect(headline(page)).toHaveText(
    'The worker is deciding what to do next',
  );
  await expect(dot).toHaveAttribute('data-cinder-status', 'online');
});

test('[run-now] a run that has started nothing says so in a line instead of drawing an empty axis', async ({
  page,
}) => {
  await openRun(page, {
    status: 'running',
    blocker: 'workflow-task',
    bare: true,
  });
  await expect(page.locator('[data-over-time-empty]')).toContainText(
    'Nothing has started yet.',
  );
  await expect(page.locator('[data-frontier]')).toHaveCount(0);
  await openRun(page, { status: 'completed', bare: true });
  await expect(page.locator('[data-over-time-empty]')).toContainText(
    'This run started no activities, timers or child workflows.',
  );
  await expect(page.locator('[data-frontier]')).toHaveCount(0);
  await openRun(page, scenarios.open);
  await expect(page.locator('[data-over-time-empty]')).toHaveCount(0);
  await expect(page.locator('[data-frontier]')).toBeVisible();
});

test('[run-now] a bar that waited for a worker keeps its label on the part where it ran, never across the seam', async ({
  page,
}) => {
  for (const scenario of [scenarios.completed, scenarios.failed]) {
    await openRun(page, scenario);
    const crossing = await page.evaluate(() => {
      const found: string[] = [];
      for (const bar of document.querySelectorAll('[data-frontier] .bar')) {
        const waiting = bar.querySelector('.waiting');
        const running = bar.querySelector('.running');
        const label = bar.querySelector('.label');
        if (!waiting || !running || !label) continue;
        const seam = running.getBoundingClientRect().left;
        const text = label.getBoundingClientRect();
        if (text.left < seam - 1 && text.right > seam + 1)
          found.push(label.textContent ?? '');
      }
      return found;
    });
    expect(crossing).toEqual([]);
  }
});

test('[run-now] a run that could not be read shows an error and no status placeholder, and offers to read again under the message', async ({
  page,
}) => {
  await openRun(
    page,
    { status: 'running', describeFails: 'UNAVAILABLE' },
    { unread: true },
  );
  const failure = page.locator('[data-read-failure="UNAVAILABLE"]');
  await expect(failure).toContainText('The run could not be read');
  await expect(failure.locator('.cinder-callout')).toHaveAttribute(
    'data-cinder-variant',
    'danger',
  );
  // Nothing is loading, so the header holds no placeholder pill.
  await expect(page.locator('[data-run-header] .cinder-skeleton')).toHaveCount(
    0,
  );
  const message = await failure
    .getByText('The server did not answer.')
    .boundingBox();
  const button = await failure
    .getByRole('button', { name: 'Read again' })
    .boundingBox();
  expect(button?.y ?? 0).toBeGreaterThan(message?.y ?? 0);
});

test('[run-now] a closed run that reports no worker versioning has no Versioning group, and an open one still does', async ({
  page,
}) => {
  await openRun(page, scenarios.completed);
  const closedRail = await facts(page);
  await expect(
    closedRail.getByRole('heading', { name: 'Versioning' }),
  ).toHaveCount(0);
  await expect(
    closedRail.getByText('reports no worker versioning'),
  ).toHaveCount(0);
  await openRun(page, scenarios.open);
  await expect(
    (await facts(page)).getByRole('heading', { name: 'Versioning' }),
  ).toBeVisible();
});

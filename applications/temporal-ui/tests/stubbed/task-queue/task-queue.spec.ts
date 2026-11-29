import { expect, test, type Page } from '@playwright/test';
import {
  billingWorkflow,
  now,
  ordersActivity,
  ordersWorkflow,
  queueHandlers,
  unreportedWorkflow,
  type PageOptions,
} from '../../fixtures/task-queue/task-queue.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import { freezeTimers, thawTimers } from '../../support/two-press.ts';

const base = '/connections/local/namespaces/default/task-queues';
const shell = namespaceListHandler(['default', 'payments']);

/** Opens a queue page on the stub, with the time fixed so every "ago" reads the same. */
async function open(
  page: Page,
  path: string,
  options: PageOptions = {},
  extra: StubHandlers = {},
) {
  await page.clock.setFixedTime(new Date(now));
  const stub = await installGatewayStub(page, {
    ...shell,
    ...queueHandlers(options),
    ...extra,
  });
  await visit(page, `${base}/${path}`);
  return stub;
}
const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);
const main = (page: Page) => page.locator('main');

test('[task-queue] honors the queue and the task type, and passes both to task-queue.section and task-queue.diagnose', async ({
  page,
}) => {
  const { requests } = await open(page, 'orders/activity');
  await expect(
    page.getByRole('heading', { level: 1, name: /orders/ }),
  ).toBeVisible();
  await expect(
    page.getByText('Activity task queue. Times are UTC.'),
  ).toBeVisible();
  const sections = operations(requests, 'task-queue.section');
  expect(
    sections
      .map((request) => (request.input as { section: string }).section)
      .sort(),
  ).toEqual(['configuration', 'pollers', 'routing', 'statistics']);
  for (const request of sections)
    expect((request.input as { queue: unknown }).queue).toEqual({
      kind: 'task-queue',
      connectionId: 'local',
      namespace: 'default',
      taskQueue: 'orders',
      taskType: 'activity',
    });
  await page.getByRole('button', { name: 'Diagnose this queue' }).click();
  await expect(page.locator('[data-diagnosis-row="activity"]')).toBeVisible();
  const [diagnose] = operations(requests, 'task-queue.diagnose');
  expect(diagnose?.input).toEqual({
    queue: {
      kind: 'task-queue',
      connectionId: 'local',
      namespace: 'default',
      taskQueue: 'orders',
    },
    taskType: 'activity',
    sampleIntervalMs: 0,
  });
});

test('[task-queue] a task type that is none of the three is not a queue, and nothing is read', async ({
  page,
}) => {
  const { requests } = await open(page, 'orders/priority');
  await expect(page.getByText('No task queue by this name')).toBeVisible();
  expect(operations(requests, 'task-queue.section')).toHaveLength(0);
  expect(operations(requests, 'task-queue.diagnose')).toHaveLength(0);
});

test('[task-queue] the page title is the queue name in monospace, with its kind above it', async ({
  page,
}) => {
  await open(page, 'orders/workflow');
  const title = page.getByRole('heading', { level: 1 });
  await expect(title.locator('code')).toHaveText('orders');
  await expect(title.getByText('Task queue', { exact: true })).toBeVisible();
  const family = await title
    .locator('code')
    .evaluate((element) => getComputedStyle(element).fontFamily);
  expect(family).toMatch(/mono/i);
});

test('[task-queue] a queue is reached by its address, because queues cannot be listed', async ({
  page,
}) => {
  const { requests } = await open(page, 'lab-queue/workflow');
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'lab-queue',
  );
  await expect(page.getByText('No backlog').first()).toBeVisible();
  expect(operations(requests, 'worker.list')).not.toHaveLength(0);
  expect(
    requests.filter(
      (request) =>
        request.operation.endsWith('.list') &&
        request.operation !== 'worker.list' &&
        request.operation !== 'namespace.list',
    ),
  ).toHaveLength(0);
});

test('[task-queue] statistics the server did not report say Not reported by the server and never 0', async ({
  page,
}) => {
  await open(page, 'quiet/workflow', { queues: [unreportedWorkflow] });
  const stats = page.locator('[data-queue-statistics]');
  await expect(
    stats.getByText('Backlog not reported', { exact: true }),
  ).toBeVisible();
  for (const name of [
    'Backlog',
    'Oldest task',
    'Added per second',
    'Dispatched per second',
  ])
    await expect(
      stats
        .locator('div', { has: page.getByText(name, { exact: true }) })
        .getByText('Not reported by the server')
        .first(),
    ).toBeVisible();
  await expect(stats).not.toContainText(/(^|\s)0(\s|$)/);
});

test('[task-queue] tasks are waiting and nothing is polling says so, and names the last worker', async ({
  page,
}) => {
  await open(page, 'billing/workflow', { queues: [billingWorkflow] });
  const stats = page.locator('[data-queue-statistics]');
  await expect(stats).toHaveAttribute('data-queue-status', 'Stuck');
  await expect(
    stats.getByText('1,240 tasks waiting, no pollers'),
  ).toBeVisible();
  await expect(
    stats.getByText(
      'Open runs on this queue make no progress until a worker polls it',
    ),
  ).toBeVisible();
  const none = page.locator('[data-no-pollers]');
  await expect(none).toContainText('No pollers in the last 5 minutes.');
  await expect(none).toContainText('The last known worker was billing-7');
  await expect(none).toContainText('its last heartbeat was 3 min ago');
  await expect(none.getByRole('link', { name: 'billing-7' })).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/workers/billing-7',
  );
});

test('[task-queue] pollers that keep up with the queue are named by worker, with the build', async ({
  page,
}) => {
  await open(page, 'orders/workflow', { queues: [ordersWorkflow] });
  const stats = page.locator('[data-queue-statistics]');
  await expect(stats).toHaveAttribute('data-queue-status', 'No backlog');
  await expect(
    stats.getByText('2 pollers, last poll 1 s ago').first(),
  ).toBeVisible();
  const table = page.getByRole('table', {
    name: 'Pollers on orders, workflow',
  });
  await expect(
    table.getByRole('link', { name: 'worker@lab-1' }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/workers/worker%40lab-1',
  );
  await expect(table.getByText('2026.11.20')).toBeVisible();
  await expect(
    table.getByText('worker@lab', { exact: true }).first(),
  ).toBeVisible();
});

test('[task-queue] a backlog with pollers says Backlog and how many tasks wait', async ({
  page,
}) => {
  await open(page, 'orders/activity', { queues: [ordersActivity] });
  const stats = page.locator('[data-queue-statistics]');
  await expect(stats).toHaveAttribute('data-queue-status', 'Backlog');
  await expect(stats.getByText('1,240 tasks waiting')).toBeVisible();
  await expect(stats.getByText('38 s')).toBeVisible();
});

test('[task-queue] has no layout problems on the queue route', async ({
  page,
}) => {
  await open(page, 'orders/activity');
  await expect(page.locator('[data-queue-statistics]')).toBeVisible();
  await assertNoOverlap(page);
  await visit(page, `${base}/billing/workflow`);
  await expect(page.locator('[data-no-pollers]')).toBeVisible();
  await assertNoOverlap(page);
  await expect(main(page)).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// Diagnosis

const diagnose = (page: Page) =>
  page.getByRole('button', { name: 'Diagnose this queue' });
/** Picks a task type in the diagnosis, whether the control is a row of segments or, on a phone, a select. */
async function chooseTypes(page: Page, name: string) {
  // The control measures itself first: its segments are hidden until it knows whether they fit.
  const select = page.locator('#diagnose-type-select');
  const segments = page.locator('#diagnose-type:not([aria-hidden])');
  await expect(select.or(segments).first()).toBeVisible();
  if (await select.isVisible()) await select.selectOption({ label: name });
  else await segments.getByText(name, { exact: true }).click();
}
const twoSamples = async (page: Page, interval?: string) => {
  await page.getByText('Two samples', { exact: true }).first().click();
  if (interval !== undefined)
    await page
      .getByRole('spinbutton', { name: 'Time between samples' })
      .fill(interval);
  await page.keyboard.press('Tab');
};

test('[task-queue] a diagnosis is one snapshot, or two samples with an interval from 100 to 10,000 ms, and an interval outside it sends nothing', async ({
  page,
}) => {
  const { requests } = await open(page, 'orders/workflow');
  await diagnose(page).click();
  await expect(page.locator('[data-diagnosis-row="workflow"]')).toBeVisible();
  expect(
    (
      operations(requests, 'task-queue.diagnose')[0]!.input as {
        sampleIntervalMs: number;
      }
    ).sampleIntervalMs,
  ).toBe(0);
  await twoSamples(page);
  for (const bad of ['50', '99', '10001', '2500.5']) {
    await page
      .getByRole('spinbutton', { name: 'Time between samples' })
      .fill(bad);
    await page.keyboard.press('Tab');
    await expect(
      page.getByText('Use a whole number from 100 to 10,000 milliseconds.'),
    ).toBeVisible();
    const before = operations(requests, 'task-queue.diagnose').length;
    await diagnose(page).click();
    await page.waitForTimeout(200);
    expect(operations(requests, 'task-queue.diagnose')).toHaveLength(before);
  }
  for (const good of ['100', '10000']) {
    await page
      .getByRole('spinbutton', { name: 'Time between samples' })
      .fill(good);
    await page.keyboard.press('Tab');
    const before = operations(requests, 'task-queue.diagnose').length;
    await diagnose(page).click();
    await expect
      .poll(() => operations(requests, 'task-queue.diagnose').length)
      .toBe(before + 1);
    expect(
      (
        operations(requests, 'task-queue.diagnose').at(-1)!.input as {
          sampleIntervalMs: number;
        }
      ).sampleIntervalMs,
    ).toBe(Number(good));
    await expect(diagnose(page)).toBeEnabled();
  }
  await expect(
    page
      .locator('[data-diagnosis-row]')
      .getByText(/Two samples\./)
      .first(),
  ).toBeVisible();
});

test('[task-queue] Workflow and Activity leaves the task type out of the request, and a single type names it', async ({
  page,
}) => {
  const { requests } = await open(page, 'orders/workflow');
  await chooseTypes(page, 'Workflow and Activity');
  await diagnose(page).click();
  await expect(page.locator('[data-diagnosis-row="activity"]')).toBeVisible();
  await expect(page.locator('[data-diagnosis-row="workflow"]')).toBeVisible();
  expect(
    operations(requests, 'task-queue.diagnose')[0]?.input,
  ).not.toHaveProperty('taskType');
  await expect(
    page.getByText("For the Activity queue, not this page's Workflow queue.", {
      exact: false,
    }),
  ).toBeVisible();
});

const titles: Record<string, string> = {
  'no-recent-pollers': 'No recent pollers',
  'backlog-growing': 'Backlog grew',
  'backlog-aging': 'Backlog aged',
  'rate-limit-configured': 'Limit configured',
  'rate-limit-active': 'Rate limiting active',
  'routed-build-no-pollers': 'Routed build, no pollers',
  'insufficient-evidence': 'Not enough evidence',
  'slots-exhausted': 'Slots all in use',
  'resource-limit-reached': 'Resource limit reached',
  'downstream-latency-limit-exceeded': 'Downstream latency above limit',
};

test('[task-queue] the eight scenarios of the design are answered, and together their findings are the ten finding codes, each with a title, its sample and its section', async ({
  page,
}) => {
  const seen = new Set<string>();
  const scenarios = [
    { scenario: 'saturated', queue: 'orders', interval: undefined },
    { scenario: 'stuck', queue: 'orders', interval: undefined },
    { scenario: 'limited', queue: 'orders', interval: '1000' },
    { scenario: 'steady', queue: 'orders', interval: '1000' },
    { scenario: 'routed', queue: 'orders', interval: undefined },
    { scenario: 'thin', queue: 'orders', interval: undefined },
  ] as const;
  for (const { scenario, queue, interval } of scenarios) {
    await open(page, `${queue}/workflow`, { scenario });
    await chooseTypes(page, 'Workflow and Activity');
    if (interval !== undefined) await twoSamples(page, interval);
    await diagnose(page).click();
    await expect(page.locator('[data-diagnosis-row="activity"]')).toBeVisible();
    for (const trigger of await page
      .getByRole('button', { name: 'Evidence and next check' })
      .all())
      await trigger.click();
    for (const finding of await page.locator('[data-finding]').all()) {
      const code = (await finding.getAttribute('data-finding')) ?? '';
      seen.add(code);
      await expect(
        finding.getByText(titles[code] ?? 'missing title', { exact: true }),
      ).toBeVisible();
      await expect(finding).toContainText(
        /Sample \d, (statistics|pollers|configuration|routing|versions|telemetry|workers)/,
      );
    }
  }
  expect([...seen].sort()).toEqual(Object.keys(titles).sort());
});

test('[task-queue] a connection that may not read the Activity queue says so for that row only, with the code after', async ({
  page,
}) => {
  await open(page, 'orders/workflow', { scenario: 'denied' });
  await chooseTypes(page, 'Workflow and Activity');
  await diagnose(page).click();
  const denied = page.locator('[data-diagnosis-row="activity"]');
  await expect(
    denied.getByText('This connection may not read the activity queue'),
  ).toBeVisible();
  await expect(denied.locator('table')).toHaveCount(0);
  await expect(
    page.locator('[data-diagnosis-row="workflow"] [data-finding]').first(),
  ).toBeVisible();
});

test('[task-queue] a read that fails as a whole shows no partial report, and the code after the sentence', async ({
  page,
}) => {
  await open(page, 'orders/workflow', { scenario: 'failed' });
  await diagnose(page).click();
  const failed = page.locator('[data-diagnosis-failed]');
  await expect(failed).toContainText('The diagnosis did not finish');
  await expect(failed).toContainText('No partial report is shown');
  await expect(
    failed.locator('[data-error-code="DEADLINE_EXCEEDED"]'),
  ).toBeVisible();
  await expect(page.locator('[data-diagnosis-row]')).toHaveCount(0);
});

// ---------------------------------------------------------------------------------------------
// Telemetry

const telemetrySection = (page: Page) => page.locator('[data-queue-telemetry]');
const readTelemetry = (page: Page) =>
  page.getByRole('button', { name: 'Read telemetry' }).click();

test('[task-queue] telemetry that is not installed says so and offers no control and sends nothing', async ({
  page,
}) => {
  const { requests } = await open(page, 'orders/activity', {
    telemetry: 'not-installed',
  });
  await expect(
    telemetrySection(page).locator('[data-telemetry-state="not-installed"]'),
  ).toContainText('Telemetry is not installed here');
  await expect(
    page.getByRole('button', { name: 'Read telemetry' }),
  ).toHaveCount(0);
  expect(operations(requests, 'task-queue.telemetry')).toHaveLength(0);
});

test('[task-queue] telemetry reads the page task type over a window of at most 60 seconds and draws each measure against its limit', async ({
  page,
}) => {
  const { requests } = await open(page, 'orders/activity');
  const section = telemetrySection(page);
  await expect(
    section.getByText('A read. The window is at most 60 seconds.'),
  ).toBeVisible();
  const window = section.getByLabel('Window, ending now');
  const values = await window
    .locator('option')
    .evaluateAll((options) =>
      options.map((option) => Number((option as HTMLOptionElement).value)),
    );
  expect(Math.max(...values)).toBe(60);
  await window.selectOption('60');
  await readTelemetry(page);
  const table = section.getByRole('table', {
    name: 'Telemetry for orders, activity',
  });
  await expect(table.getByText('Every slot is in use')).toBeVisible();
  await expect(table.getByText('At or above the limit').first()).toBeVisible();
  await expect(
    table.getByText('Above the limit', { exact: true }),
  ).toBeVisible();
  const [request] = operations(requests, 'task-queue.telemetry');
  const input = request?.input as {
    queue: { taskType: string };
    from: number;
    to: number;
  };
  expect(input.queue.taskType).toBe('activity');
  expect(input.to - input.from).toBeLessThanOrEqual(60_000);
  expect(input.to - input.from).toBe(60_000);
});

for (const [host, state, words] of [
  ['silent', 'unreported', 'The source returned no observation'],
  ['outside', 'unavailable', 'The source reported a time outside the window'],
  ['denied', 'unavailable', 'Telemetry could not be read'],
  ['refused', 'unavailable', 'Telemetry could not be read'],
] as const) {
  test(`[task-queue] telemetry whose source is ${host} says ${words.toLowerCase()} and shows no figure`, async ({
    page,
  }) => {
    await open(page, 'orders/activity', { telemetryHost: host });
    await readTelemetry(page);
    const result = telemetrySection(page).locator(
      `[data-telemetry-state="${state}"]`,
    );
    await expect(result).toContainText(words);
    await expect(telemetrySection(page).getByRole('table')).toHaveCount(0);
    if (host === 'outside')
      await expect(result).toContainText('INVALID_RESPONSE');
    if (host === 'denied' || host === 'refused')
      await expect(result).toContainText('FORBIDDEN');
  });
}

// ---------------------------------------------------------------------------------------------
// Fleet

const fleet = (page: Page) => page.locator('[data-fleet-scaling]');
const replicas = (page: Page, value: string) =>
  page
    .getByRole('spinbutton', { name: 'Desired replicas' })
    .fill(value)
    .then(() => page.keyboard.press('Tab'));
const prepare = (page: Page) =>
  page.getByRole('button', { name: 'Prepare a plan' });

test('[task-queue] a fleet that is not installed says so and offers no control', async ({
  page,
}) => {
  const { requests } = await open(page, 'orders/workflow', {
    fleet: 'not-installed',
  });
  await expect(fleet(page)).toContainText(
    'Worker fleet scaling is not installed here',
  );
  await expect(
    page.getByRole('spinbutton', { name: 'Desired replicas' }),
  ).toHaveCount(0);
  expect(operations(requests, 'worker-fleet.prepare')).toHaveLength(0);
});

test('[task-queue] a replica count is a whole number from 0 to 10,000, and a count outside it prepares nothing', async ({
  page,
}) => {
  const { requests } = await open(page, 'orders/workflow');
  await expect(prepare(page)).toBeDisabled();
  for (const bad of ['10001', '-1', '2.5']) {
    await replicas(page, bad);
    await expect(
      page.getByText('Use a whole number from 0 to 10,000.'),
    ).toBeVisible();
    await expect(prepare(page)).toBeDisabled();
  }
  expect(operations(requests, 'worker-fleet.prepare')).toHaveLength(0);
  await replicas(page, '10000');
  await expect(prepare(page)).toBeEnabled();
  await replicas(page, '0');
  await expect(prepare(page)).toBeEnabled();
});

for (const width of [768, 1280])
  test(`[task-queue] the telemetry task type and window share a row at ${width}, with the button on its own row under them`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, 'orders/workflow');
    const box = async (selector: string) =>
      (await page.locator(selector).boundingBox())!;
    const type = await box('#telemetry-task-type');
    const window = await box('#telemetry-window');
    const button = (await page
      .getByRole('button', { name: 'Read telemetry' })
      .boundingBox())!;
    expect(window.y).toBe(type.y);
    expect(window.x).toBeGreaterThan(type.x + type.width);
    expect(button.y).toBeGreaterThan(type.y + type.height);
    expect(button.x).toBe(type.x);
  });

for (const width of [390, 768, 1280])
  test(`[task-queue] the interval and replica fields have a one-line label and their range as a description under the field at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    await open(page, 'orders/workflow');
    await page.getByText('Two samples', { exact: true }).first().click();
    const measure = (id: string) =>
      page.locator(`#${id}`).evaluate((input, id) => {
        const label = document.querySelector<HTMLElement>(`label[for="${id}"]`);
        const describedBy = input.getAttribute('aria-describedby') ?? '';
        const description = describedBy
          .split(' ')
          .map((part) => document.getElementById(part))
          .find((node) => node !== null && node.textContent?.includes(' to '));
        const group = input.closest('.cinder-input-group') ?? input;
        return {
          label: label?.textContent?.trim(),
          lines: label
            ? Math.round(
                label.getBoundingClientRect().height /
                  parseFloat(getComputedStyle(label).lineHeight),
              )
            : 0,
          description: description?.textContent?.trim(),
          gap: description
            ? description.getBoundingClientRect().top -
              group.getBoundingClientRect().bottom
            : Number.NaN,
        };
      }, id);
    const interval = await measure('diagnose-interval');
    expect(interval).toMatchObject({
      label: 'Time between samples',
      lines: 1,
      description: 'From 100 to 10,000.',
    });
    const replicasField = await measure('fleet-replicas');
    expect(replicasField).toMatchObject({
      label: 'Desired replicas',
      lines: 1,
      description: 'A whole number from 0 to 10,000.',
    });
    for (const field of [interval, replicasField]) {
      expect(field.gap).toBeGreaterThanOrEqual(4);
      expect(field.gap).toBeLessThanOrEqual(8);
    }
  });

test('[task-queue] a fleet plan is reviewed beside the page, lives five minutes, says it changes the fleet outside Temporal, and applies with its digest', async ({
  page,
}) => {
  const { requests } = await open(page, 'orders/workflow');
  await replicas(page, '9');
  await prepare(page).click();
  const review = page.locator('[data-fleet-review]');
  await expect(
    review.getByText('Scale orders-workers from 6 to 9'),
  ).toBeVisible();
  await expect(review).toContainText('Add 3 replicas');
  await expect(review).toContainText('21:42:10, expires 21:47:10 UTC');
  await expect(review).toContainText(
    'Changes your worker fleet, outside Temporal.',
  );
  await expect(
    page.getByRole('button', { name: 'Plan under review' }),
  ).toBeVisible();
  const [prepared] = operations(requests, 'worker-fleet.prepare');
  expect(prepared?.input).toEqual({
    desired: {
      queue: {
        kind: 'task-queue',
        connectionId: 'local',
        namespace: 'default',
        taskQueue: 'orders',
        taskType: 'workflow',
      },
      replicas: 9,
    },
  });
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Apply plan: set 9 replicas' })
    .click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
  await expect(
    review.getByText('The host accepted the new count'),
  ).toBeVisible();
  const [applied] = operations(requests, 'worker-fleet.apply');
  const body = applied?.input as {
    confirm: string;
    plan: { digest: string; desired: { replicas: number } };
  };
  expect(body.confirm).toBe(body.plan.digest);
  expect(body.plan.desired.replicas).toBe(9);
});

test('[task-queue] a plan for the count the fleet already has sends nothing to the host, and zero replicas is warned about', async ({
  page,
}) => {
  await open(page, 'orders/workflow', { fleetObserved: 3 });
  await replicas(page, '3');
  await prepare(page).click();
  await expect(page.locator('[data-fleet-review]')).toContainText(
    'None, the fleet already has this count',
  );
  await expect(
    page.getByRole('button', { name: 'Apply plan: keep this count' }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Close drawer' }).click();
  await replicas(page, '0');
  await prepare(page).click();
  await expect(
    page.getByText('Zero replicas leaves nothing to poll this queue'),
  ).toBeVisible();
});

for (const [outcome, words, code] of [
  [
    'signature',
    'The worker fleet plan is invalid or has been modified',
    'INVALID_INPUT',
  ],
  ['expired', 'The worker fleet plan has expired', 'CONFLICT'],
  ['changed', 'The worker fleet changed before apply', 'CONFLICT'],
] as const) {
  test(`[task-queue] a fleet plan that is ${outcome} says nothing was sent and offers a new plan`, async ({
    page,
  }) => {
    await open(page, 'orders/workflow', { fleetOutcome: outcome });
    await replicas(page, '9');
    await prepare(page).click();
    await freezeTimers(page);
    await page
      .getByRole('button', { name: 'Apply plan: set 9 replicas' })
      .click();
    await page.getByRole('button', { name: /press again/i }).click();
    await thawTimers(page);
    const failure = page.locator(`[data-fleet-failure="${code}"]`);
    await expect(failure).toContainText(words);
    await expect(failure).toContainText('not-dispatched');
    await expect(
      failure.getByRole('button', { name: 'Prepare a new plan' }),
    ).toBeVisible();
  });
}

test('[task-queue] a fleet host that fails after dispatch is UNKNOWN_OUTCOME, says check the fleet, and offers no new plan', async ({
  page,
}) => {
  await open(page, 'orders/workflow', { fleetOutcome: 'adapter' });
  await replicas(page, '9');
  await prepare(page).click();
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Apply plan: set 9 replicas' })
    .click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
  const failure = page.locator('[data-fleet-failure="UNKNOWN_OUTCOME"]');
  await expect(failure).toContainText('Unknown, check the fleet');
  await expect(
    failure.getByRole('button', { name: 'Prepare a new plan' }),
  ).toHaveCount(0);
});

for (const [outcome, title, code] of [
  ['forbidden', 'You may not prepare a plan for this queue', 'FORBIDDEN'],
  ['unavailable', 'The host could not read the fleet', 'UNAVAILABLE'],
] as const) {
  test(`[task-queue] preparing a fleet plan that the host ${outcome === 'forbidden' ? 'forbids' : 'cannot read'} says ${title.toLowerCase()}`, async ({
    page,
  }) => {
    await open(page, 'orders/workflow', { fleetOutcome: outcome });
    await replicas(page, '4');
    await prepare(page).click();
    await expect(page.locator(`[data-fleet-refusal]`)).toContainText(title);
    await expect(page.locator(`[data-fleet-refusal]`)).toContainText(code);
    await expect(page.locator('[data-fleet-review]')).toHaveCount(0);
  });
}

test('[task-queue] the queue configuration command is not built: no control for it and no request', async ({
  page,
}) => {
  const { requests } = await open(page, 'orders/workflow');
  await expect(page.locator('[data-queue-statistics]')).toBeVisible();
  for (const name of [/rate limit/i, /change configuration/i, /fairness/i])
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  expect(operations(requests, 'task-queue.change-configuration')).toHaveLength(
    0,
  );
});

// ---------------------------------------------------------------------------------------------
// Edges and placeholders

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`[task-queue] the figures, the pollers and the configuration rows start on the heading's edge at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await open(page, 'orders/workflow');
    await expect(
      page.getByRole('table', { name: /Pollers on orders/ }),
    ).toBeVisible();
    const edges = await page.evaluate(() => {
      const textEdge = (element: Element) => {
        const range = document.createRange();
        range.selectNodeContents(element);
        return range.getBoundingClientRect().left;
      };
      const visible = (element: Element) => element.getClientRects().length > 0;
      return {
        column:
          document.querySelector('h1')?.getBoundingClientRect().left ?? NaN,
        figures: [
          ...document.querySelectorAll(
            '[data-queue-statistics] dl > div:first-child dt',
          ),
        ].map(textEdge),
        rows: [
          ...document.querySelectorAll(
            '.cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__row',
          ),
        ]
          .map((row) => row.querySelector('th, td'))
          .filter((cell): cell is Element => cell !== null)
          .map(textEdge),
        // The rail's rows share the edge once the rail stacks into the content, as the phone draws it.
        terms: [
          ...document.querySelectorAll(
            '.cinder-description-list[data-cinder-stacked] .cinder-description-list__row dt',
          ),
        ]
          .filter(visible)
          .map(textEdge),
      };
    });
    expect(edges.figures.length).toBeGreaterThan(0);
    for (const left of edges.figures)
      expect(Math.abs(left - edges.column)).toBeLessThanOrEqual(1);
    if (viewport.width < 700) {
      expect(edges.rows.length).toBe(2);
      for (const left of edges.rows)
        expect(Math.abs(left - edges.column)).toBeLessThanOrEqual(1);
    }
    // The configuration sits in the rail beside the content at 1280, and under a disclosure on a phone.
    if (viewport.width >= 1100) expect(edges.terms.length).toBeGreaterThan(3);
  });
}

type Blocks = {
  title: { top: number; height: number };
  content: { top: number; height: number }[];
  figures: number;
  /** The tops of the rail's rows, empty where the rail is not beside the content. */
  rail: number[];
};
async function placeholderBlocks(
  page: Page,
  options: PageOptions,
  path: string,
  viewport: { width: number; height: number },
): Promise<{ loading: Blocks; loaded: Blocks }> {
  await page.setViewportSize(viewport);
  let release: () => void = () => undefined;
  const held = new Promise<void>((resolve) => (release = resolve));
  const handlers = queueHandlers(options);
  await open(page, path, options, {
    'task-queue.section': async (input) => {
      await held;
      return handlers['task-queue.section']!(input);
    },
  });
  await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  const measure = () =>
    page.evaluate(() => {
      const box = (element: Element) => {
        const rect = element.getBoundingClientRect();
        return { top: rect.top + scrollY, height: rect.height };
      };
      const content = document.querySelector(
        '[data-state-gate] .detail > .content',
      );
      return {
        rail: [
          ...document.querySelectorAll(
            '[data-state-gate] .hold-rail .hold-term, [data-queue-configuration="rail"] .cinder-description-list__row',
          ),
        ]
          .filter((row) => row.getClientRects().length > 0)
          .map((row) => Math.round(row.getBoundingClientRect().top + scrollY)),
        figures: document.querySelectorAll(
          '[data-state-gate] .hold-figures .hold-term, [data-queue-statistics] .figures > *',
        ).length,
        title: box(document.querySelector('.cinder-page-header')!),
        content: [...(content?.children ?? [])]
          .filter(
            (child) =>
              child.getClientRects().length > 0 &&
              child.getBoundingClientRect().height > 0,
          )
          .map(box),
      };
    });
  const loading = await measure();
  release();
  await expect(page.locator('[data-queue-statistics]')).toBeVisible();
  return { loading, loaded: await measure() };
}

for (const viewport of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  // 900 is where the shell's sidebar takes 310px from the column (a table stacks there) and 1101
  // where the rail does, so the column is as narrow as a phone's on a wide screen.
  { width: 900, height: 900 },
  { width: 1101, height: 900 },
  { width: 1280, height: 800 },
]) {
  test(`[task-queue] the loading placeholder holds the header, the statistics and each section where the loaded page puts them at ${viewport.width}`, async ({
    page,
  }) => {
    // The placeholder holds a queue with pollers and a host that installs telemetry and a fleet. A
    // queue with no pollers is the named exception for its content height, and a host that installs
    // neither is the exception for the telemetry and fleet sections; both are held below.
    const { loading, loaded } = await placeholderBlocks(
      page,
      { queues: [ordersWorkflow] },
      'orders/workflow',
      viewport,
    );
    expect(
      Math.abs(loading.title.height - loaded.title.height),
    ).toBeLessThanOrEqual(2);
    expect(loading.content.length).toBe(loaded.content.length);
    expect(
      Math.abs(loading.content[0]!.top - loaded.content[0]!.top),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(loading.content[0]!.height - loaded.content[0]!.height),
    ).toBeLessThanOrEqual(2);
    // The placeholder draws the figures the loaded statistics block draws, so none wraps into a row
    // the loaded block does not have.
    expect(loading.figures).toBe(loaded.figures);
    // Beside the content, the rail's configuration holds each row where the loaded rail puts it.
    expect(loaded.rail.length).toBe(viewport.width > 1100 ? 6 : 0);
    expect(loading.rail.length).toBe(loaded.rail.length);
    loaded.rail.forEach((top, index) =>
      expect(
        Math.abs(top - loading.rail[index]!),
        `rail row ${index} starts ${loading.rail[index]} loading and ${top} loaded`,
      ).toBeLessThanOrEqual(2),
    );
    loaded.content.forEach((block, index) => {
      const held = loading.content[index]!;
      expect(
        Math.abs(1 - held.height / block.height),
        `block ${index} is ${held.height}px loading and ${block.height}px loaded`,
      ).toBeLessThanOrEqual(0.03);
      expect(
        Math.abs(held.top - block.top),
        `block ${index} starts ${held.top} loading and ${block.top} loaded`,
      ).toBeLessThanOrEqual(
        // The first block's 2px, and 3% of each block above this one: the most the heights above
        // may drift between them.
        2 + (block.top - loaded.content[0]!.top) * 0.03,
      );
    });
  });
}

test('[task-queue] a queue with no pollers, and a host that installs no telemetry or fleet, are the named exceptions for the content height and hold the header and the statistics block', async ({
  page,
}) => {
  const cases: [PageOptions, string][] = [
    [{ queues: [billingWorkflow] }, 'billing/workflow'],
    [
      {
        queues: [ordersWorkflow],
        telemetry: 'not-installed',
        fleet: 'not-installed',
      },
      'orders/workflow',
    ],
  ];
  for (const [options, path] of cases) {
    const { loading, loaded } = await placeholderBlocks(page, options, path, {
      width: 1280,
      height: 800,
    });
    expect(
      Math.abs(loading.title.height - loaded.title.height),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(loading.content[0]!.top - loaded.content[0]!.top),
    ).toBeLessThanOrEqual(2);
  }
});

// The loaded blocks change height where their content wraps differently, which depends on the width
// of the column and not the screen's. The placeholder changes at the same column widths (container
// queries in `task-queue-page.svelte`), so each width either side of every change is held, in
// pixels and not in a share: the four figures wrap below a column of 623px, the pollers stack
// below 640px, and the telemetry's and the diagnosis's controls wrap at 373 to 613px. Below 900px
// the column is the screen less 32px.
for (const column of [373, 375, 383, 463, 527, 607, 613, 623, 640])
  for (const side of [-1, 1])
    test(`[task-queue] the loading placeholder changes height where the loaded blocks do, ${side < 0 ? 'just under' : 'at'} a column of ${column}px`, async ({
      page,
    }) => {
      const { loading, loaded } = await placeholderBlocks(
        page,
        { queues: [ordersWorkflow] },
        'orders/workflow',
        { width: column + 32 + (side < 0 ? -2 : 1), height: 900 },
      );
      expect(loading.content.length).toBe(loaded.content.length);
      loaded.content.forEach((block, index) =>
        expect(
          Math.abs(loading.content[index]!.height - block.height),
          `block ${index} is ${loading.content[index]!.height}px loading and ${block.height}px loaded`,
        ).toBeLessThanOrEqual(2),
      );
    });

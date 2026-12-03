import { expect, test, type Page } from '@playwright/test';
import {
  billingWorkflow,
  failure,
  listHandlers,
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
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';
import { assertNoHorizontalScroll } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import { scrollPage } from '../../support/scroll.ts';

// Every state of the task queue page the design draws, each measured at a phone and a desktop
// width in light and dark, on a touch screen at 390 and 768, and for the page rhythm
// (`defineVisualChecks`). The routeId of each state names it, so each state has its own titles.

const base = '/connections/local/namespaces/default/task-queues';
const shell = namespaceListHandler(['default', 'payments']);

const withHandlers =
  (options: PageOptions, extra: StubHandlers = {}) =>
  async (page: Page): Promise<void> => {
    await page.clock.setFixedTime(new Date(now));
    await installGatewayStub(page, {
      ...shell,
      ...queueHandlers(options),
      ...extra,
    });
  };
const queues = [
  ordersWorkflow,
  ordersActivity,
  billingWorkflow,
  unreportedWorkflow,
];
const plain = withHandlers({ queues });
const statistics = (page: Page) => page.locator('[data-queue-statistics]');
/** Picks a task type, whether the control is a row of segments or, on a phone, a select. */
const chooseTypes = async (page: Page, name: string) => {
  // The control measures itself first: its segments are hidden until it knows whether they fit.
  const select = page.locator('#diagnose-type-select');
  const segments = page.locator('#diagnose-type:not([aria-hidden])');
  await expect(select.or(segments).first()).toBeVisible();
  if (await select.isVisible()) await select.selectOption({ label: name });
  else await segments.getByText(name, { exact: true }).click();
};
const diagnose = async (page: Page, two = false) => {
  if (two) {
    await page.getByText('Two samples', { exact: true }).first().click();
    await page
      .getByRole('spinbutton', { name: 'Time between samples' })
      .fill('1000');
    await page.keyboard.press('Tab');
  }
  await page.getByRole('button', { name: 'Diagnose this queue' }).click();
  await expect(page.locator('[data-diagnosis-row]').first()).toBeVisible();
  await scrollPage(page, 'top');
};

defineVisualChecks({
  routeId: 'task-queue',
  path: `${base}/orders/activity`,
  fixture: plain,
  ready: async (page) => {
    await expect(statistics(page)).toHaveAttribute(
      'data-queue-status',
      'Backlog',
    );
    await expect(
      page.getByRole('table', { name: 'Pollers on orders, activity' }),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'task-queue healthy',
  path: `${base}/orders/workflow`,
  fixture: plain,
  ready: async (page) => {
    await expect(statistics(page)).toHaveAttribute(
      'data-queue-status',
      'No backlog',
    );
  },
});

for (const colorScheme of ['light', 'dark'] as const) {
  test(`[task-queue] fleet scaling fits at 320px in ${colorScheme}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 320, height: 900 });
    await page.emulateMedia({ colorScheme });
    await plain(page);
    await visit(page, `${base}/orders/activity`);
    await expect(
      page.getByRole('spinbutton', { name: 'Desired replicas' }),
    ).toBeVisible();
    await assertNoHorizontalScroll(page);
  });
}

defineVisualChecks({
  routeId: 'task-queue stuck',
  path: `${base}/billing/workflow`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.locator('[data-no-pollers]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'task-queue unreported',
  path: `${base}/quiet/workflow`,
  fixture: plain,
  ready: async (page) => {
    await expect(
      page.getByText('Backlog not reported', { exact: true }),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'task-queue diagnosis',
  path: `${base}/orders/activity`,
  fixture: plain,
  ready: async (page) => {
    await diagnose(page, true);
  },
});

defineVisualChecks({
  routeId: 'task-queue diagnosis both types',
  path: `${base}/orders/workflow`,
  fixture: withHandlers({ queues, scenario: 'saturated' }),
  ready: async (page) => {
    await chooseTypes(page, 'Workflow and Activity');
    await diagnose(page);
  },
});

defineVisualChecks({
  routeId: 'task-queue diagnosis denied',
  path: `${base}/orders/workflow`,
  fixture: withHandlers({ queues, scenario: 'denied' }),
  ready: async (page) => {
    await chooseTypes(page, 'Workflow and Activity');
    await diagnose(page);
    await expect(
      page.getByText('This connection may not read the activity queue'),
    ).toBeVisible();
    await scrollPage(page, 'top');
  },
});

defineVisualChecks({
  routeId: 'task-queue diagnosis failed',
  path: `${base}/orders/workflow`,
  fixture: withHandlers({ queues, scenario: 'failed' }),
  ready: async (page) => {
    await page.getByRole('button', { name: 'Diagnose this queue' }).click();
    await expect(page.getByText('The diagnosis did not finish')).toBeVisible();
    await scrollPage(page, 'top');
  },
});

defineVisualChecks({
  routeId: 'task-queue telemetry',
  path: `${base}/orders/activity`,
  fixture: plain,
  ready: async (page) => {
    await page.getByRole('button', { name: 'Read telemetry' }).click();
    await expect(
      page.getByRole('table', { name: 'Telemetry for orders, activity' }),
    ).toBeVisible();
    await scrollPage(page, 'top');
  },
});

defineVisualChecks({
  routeId: 'task-queue telemetry refused',
  path: `${base}/orders/activity`,
  fixture: withHandlers({ queues, telemetryHost: 'outside' }),
  ready: async (page) => {
    await page.getByRole('button', { name: 'Read telemetry' }).click();
    await expect(
      page.getByText('The source reported a time outside the window'),
    ).toBeVisible();
    await scrollPage(page, 'top');
  },
});

defineVisualChecks({
  routeId: 'task-queue not installed',
  path: `${base}/orders/activity`,
  fixture: withHandlers({
    queues,
    telemetry: 'not-installed',
    fleet: 'not-installed',
  }),
  ready: async (page) => {
    await expect(
      page.getByText('Telemetry is not installed here'),
    ).toBeVisible();
    await expect(
      page.getByText('Worker fleet scaling is not installed here'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'task-queue fleet review',
  path: `${base}/orders/workflow`,
  fixture: plain,
  ready: async (page) => {
    await page.getByRole('spinbutton', { name: 'Desired replicas' }).fill('9');
    await page.keyboard.press('Tab');
    await page.getByRole('button', { name: 'Prepare a plan' }).click();
    await expect(
      page.getByRole('button', { name: 'Apply plan: set 9 replicas' }),
    ).toBeVisible();
    await scrollPage(page, 'top');
  },
});

defineVisualChecks({
  routeId: 'task-queue fleet refused',
  path: `${base}/orders/workflow`,
  fixture: withHandlers({ queues, fleetOutcome: 'forbidden' }),
  ready: async (page) => {
    await page.getByRole('spinbutton', { name: 'Desired replicas' }).fill('4');
    await page.keyboard.press('Tab');
    await page.getByRole('button', { name: 'Prepare a plan' }).click();
    await expect(
      page.getByText('You may not prepare a plan for this queue'),
    ).toBeVisible();
    await scrollPage(page, 'top');
  },
});

defineVisualChecks({
  routeId: 'task-queue loading',
  path: `${base}/orders/activity`,
  fixture: withHandlers(
    { queues },
    { 'task-queue.section': () => new Promise(() => undefined) },
  ),
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'task-queue read failed',
  path: `${base}/orders/activity`,
  fixture: withHandlers(
    { queues },
    { 'task-queue.section': () => failure('UNAVAILABLE', 'Temporal is down.') },
  ),
  ready: async (page) => {
    await expect(
      page.getByText("The queue's statistics could not be read"),
    ).toBeVisible();
  },
});

const listBase = '/connections/local/namespaces/default/task-queues';
const list = (page: Page) =>
  page.getByRole('table', { name: 'Task queues', exact: true });

defineVisualChecks({
  routeId: 'task-queues',
  path: listBase,
  fixture: async (page) => {
    await page.clock.setFixedTime(new Date(now));
    await installGatewayStub(page, { ...shell, ...listHandlers() });
  },
  ready: async (page) => {
    await expect(list(page)).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'task-queues empty',
  path: listBase,
  fixture: async (page) => {
    await page.clock.setFixedTime(new Date(now));
    await installGatewayStub(page, { ...shell, ...listHandlers([]) });
  },
  ready: async (page) => {
    await expect(page.getByText('No task queues yet')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'task-queues loading',
  path: listBase,
  fixture: async (page) => {
    await page.clock.setFixedTime(new Date(now));
    await installGatewayStub(page, {
      ...shell,
      ...listHandlers(),
      'worker.list': () => new Promise(() => undefined),
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

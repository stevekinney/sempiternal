import { expect, type Page } from '@playwright/test';
import {
  failure,
  lab1,
  now,
  registry,
  workerHandlers,
  bareWorker,
} from '../../fixtures/task-queue/task-queue.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';

// Every state of the workers pages the design draws, each measured like every other route.

const base = '/connections/local/namespaces/default/workers';
const shell = namespaceListHandler(['default', 'payments']);

const withHandlers =
  (handlers: StubHandlers) =>
  async (page: Page): Promise<void> => {
    await page.clock.setFixedTime(new Date(now));
    await installGatewayStub(page, { ...shell, ...handlers });
  };
const plain = withHandlers(workerHandlers(registry));
const table = (page: Page) =>
  page.getByRole('table', { name: 'Workers', exact: true });

defineVisualChecks({
  routeId: 'workers',
  path: base,
  fixture: plain,
  ready: async (page) => {
    await expect(table(page)).toBeVisible();
    await expect(
      page.getByText('Heartbeat stopped', { exact: true }),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'workers not reported',
  path: base,
  fixture: withHandlers(workerHandlers([bareWorker, lab1])),
  ready: async (page) => {
    await expect(table(page)).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'workers empty',
  path: base,
  fixture: withHandlers(workerHandlers([])),
  ready: async (page) => {
    await expect(page.getByText('No workers registered')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'workers no registry',
  path: base,
  fixture: withHandlers({
    ...workerHandlers(),
    'worker.list': () =>
      failure('UNSUPPORTED', 'ListWorkers is not implemented.'),
  }),
  ready: async (page) => {
    await expect(
      page.getByText('This server has no worker registry'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'workers loading',
  path: base,
  fixture: withHandlers({
    ...workerHandlers(),
    'worker.list': () => new Promise(() => undefined),
  }),
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'workers read failed',
  path: base,
  fixture: withHandlers({
    ...workerHandlers(),
    'worker.list': () => failure('UNAVAILABLE', 'Temporal is down.'),
  }),
  ready: async (page) => {
    await expect(page.getByText('The workers could not be read')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'worker',
  path: `${base}/worker%40lab-1`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.locator('[data-worker]')).toBeVisible();
    await expect(page.getByText('Every slot is in use').first()).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'worker stopped',
  path: `${base}/billing-7`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.locator('[data-worker-no-capacity]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'worker loading',
  path: `${base}/worker%40lab-1`,
  fixture: withHandlers({
    ...workerHandlers(),
    'worker.describe': () => new Promise(() => undefined),
  }),
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'worker not found',
  path: `${base}/nobody`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.getByText('No worker by this key')).toBeVisible();
  },
});

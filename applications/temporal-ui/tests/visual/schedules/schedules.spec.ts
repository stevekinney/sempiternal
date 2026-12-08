import { expect, type Page } from '@playwright/test';
import {
  accepted,
  capabilities,
  neverRun,
  nightly,
  now,
  planHandlers,
  quarterly,
  hourly,
  scheduleHandlers,
} from '../../fixtures/schedules/schedules.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { defineVisualChecks } from '../../support/define-visual-checks.ts';

// Every state of the schedules pages the design draws, each measured at a phone and a desktop width
// in light and dark, on a touch screen at 390 and 768, and for the page rhythm (`defineVisualChecks`).
// The routeId of each state names it, so each state has its own titles.

const base = '/connections/local/namespaces/default';
const shell = namespaceListHandler(['default', 'payments']);

const withHandlers =
  (handlers: StubHandlers) =>
  async (page: Page): Promise<void> => {
    // The page reads the time to ask for the next runs, so it is fixed for a stable capture.
    await page.clock.setFixedTime(new Date(now));
    await installGatewayStub(page, { ...shell, ...handlers });
  };
const plain = withHandlers({
  ...scheduleHandlers([nightly, hourly, quarterly, neverRun]),
  ...planHandlers(() => accepted()),
});
const body = (page: Page) => page.locator('[data-schedule-state]');

defineVisualChecks({
  routeId: 'schedules',
  path: `${base}/schedules/nightly-reconcile`,
  fixture: plain,
  ready: async (page) => {
    await expect(body(page)).toBeVisible();
    await expect(page.locator('[data-recent-runs] a').first()).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules list',
  path: `${base}/schedules`,
  fixture: plain,
  ready: async (page) => {
    await expect(
      page.getByRole('table', { name: 'Schedules', exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Daily at 02:00 UTC').first()).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules healthy',
  path: `${base}/schedules/hourly-digest`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.locator('[data-next-run]')).toContainText('Next run');
  },
});

defineVisualChecks({
  routeId: 'schedules paused',
  path: `${base}/schedules/quarterly-audit`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.getByText('Would run if resumed')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules never run',
  path: `${base}/schedules/never-run`,
  fixture: plain,
  ready: async (page) => {
    await expect(page.getByText('It has not started a run yet.')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules empty',
  path: `${base}/schedules`,
  fixture: withHandlers({ ...scheduleHandlers([]) }),
  ready: async (page) => {
    await expect(page.getByText('No schedules yet')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules backfill form',
  path: `${base}/schedules/nightly-reconcile`,
  fixture: plain,
  ready: async (page) => {
    await page.getByRole('button', { name: 'Backfill' }).click();
    await expect(page.locator('[data-backfill-form]')).toBeVisible();
    await expect(page.locator('[data-backfill-estimate]')).toContainText(
      'About',
    );
  },
});

defineVisualChecks({
  routeId: 'schedules backfill review',
  path: `${base}/schedules/nightly-reconcile`,
  fixture: plain,
  ready: async (page) => {
    await page.getByRole('button', { name: 'Backfill' }).click();
    await page.getByRole('button', { name: 'Prepare plan' }).click();
    await expect(
      page.getByRole('button', { name: 'Apply plan: Backfill' }),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules delete review',
  path: `${base}/schedules/hourly-digest`,
  fixture: plain,
  ready: async (page) => {
    await page
      .getByRole('button', { name: 'Review deletion of hourly-digest' })
      .click();
    await expect(
      page.getByRole('button', { name: 'Apply plan: Delete schedule' }),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules plan required',
  path: `${base}/schedules/nightly-reconcile`,
  fixture: withHandlers({
    ...scheduleHandlers(),
    'connection.capabilities': capabilities({
      dispatch: 'review-plan-required',
    }),
    ...planHandlers(() => accepted()),
  }),
  ready: async (page) => {
    await expect(page.locator('[data-plan-note]')).toBeVisible();
    await page.getByRole('button', { name: 'Trigger now' }).click();
    await expect(
      page.getByRole('button', { name: 'Apply plan: Trigger now' }),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules held back',
  path: `${base}/schedules/nightly-reconcile`,
  fixture: withHandlers({
    ...scheduleHandlers(),
    'connection.capabilities': capabilities({ authorization: 'forbidden' }),
  }),
  ready: async (page) => {
    await expect(
      page.getByText('Your account cannot run this action'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules unsupported',
  path: `${base}/schedules/nightly-reconcile`,
  fixture: withHandlers({
    ...scheduleHandlers(),
    'connection.capabilities': capabilities({ capability: 'unsupported' }),
  }),
  ready: async (page) => {
    await expect(
      page.getByText('The runtime says this is not supported'),
    ).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules loading',
  path: `${base}/schedules/nightly-reconcile`,
  fixture: withHandlers({
    ...scheduleHandlers(),
    // A read that never answers, so the placeholder is what is measured.
    'schedule.describe': () => new Promise(() => undefined),
  }),
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules list loading',
  path: `${base}/schedules`,
  fixture: withHandlers({
    ...scheduleHandlers(),
    'schedule.list': () => new Promise(() => undefined),
  }),
  ready: async (page) => {
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  },
});

defineVisualChecks({
  routeId: 'schedules read failed',
  path: `${base}/schedules/nightly-reconcile`,
  fixture: withHandlers({
    ...scheduleHandlers(),
    'schedule.describe': () => ({
      error: {
        code: 'UNAVAILABLE',
        message: 'Temporal is down.',
        retry: 'safe-to-retry',
        outcome: 'not-dispatched',
      },
    }),
  }),
  ready: async (page) => {
    await expect(
      page.getByText('This schedule could not be read'),
    ).toBeVisible();
  },
});

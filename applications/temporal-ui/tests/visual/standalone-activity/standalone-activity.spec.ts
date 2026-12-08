import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import {
  accepted,
  activityHandlers,
  capabilitiesWith,
  completedAfterRetries,
  firstTry,
  describeActivity,
  done,
  failed,
  failure,
  path,
  planHandlers,
  refusal,
  stamp,
} from '../../fixtures/standalone-activity/activity.ts';
import { held } from '../../fixtures/standalone-activity/state-checks.ts';
import { hold } from '../../support/hold.ts';
import { defineStandaloneVisualChecks } from '../../fixtures/standalone-activity/visual-checks.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type StubHandlers,
} from '../../support/gateway-stub.ts';

const install = async (page: Page, handlers: StubHandlers): Promise<void> => {
  await installGatewayStub(page, {
    ...namespaceListHandler(['default', 'payments']),
    ...handlers,
  });
};

/** The prototype's retrying activity, with its next attempt a few seconds away. */
const soon = () =>
  describeActivity({
    status: 'running',
    runState: 'scheduled',
    attempt: 3,
    lastFailure: failure,
    observation: {
      lastAttemptCompleteTime: stamp(Date.now() - 20_000),
      nextAttemptScheduleTime: stamp(Date.now() + 8_000),
    },
  });

const base = {
  fixture: (page: Page) =>
    install(page, {
      ...activityHandlers({ describe: soon }),
      ...planHandlers(accepted),
    }),
  ready: async (page: Page) => {
    await expect(page.locator('.cinder-spotlight__value')).toContainText(
      'Attempt 3 of 5',
    );
    await expect(
      page.getByRole('region', { name: 'Result', exact: true }),
    ).toBeVisible();
  },
};

defineStandaloneVisualChecks({
  routeId: 'standalone-activity',
  path,
  titles: [
    '[standalone-activity] has no layout problems at 390x844 in light',
    '[standalone-activity] has no layout problems at 390x844 in dark',
    '[standalone-activity] has no layout problems at 1280x800 in light',
    '[standalone-activity] has no layout problems at 1280x800 in dark',
  ],
  base,
  states: [
    {
      name: 'loading',
      // The read is held and never released, so what is measured is the placeholder.
      fixture: (page) =>
        install(
          page,
          held(
            activityHandlers({ describe: soon }),
            'standalone-activity.describe',
            hold().released,
          ),
        ),
      ready: async (page) => {
        await expect(
          page.locator('[data-state-gate="loading"]').first(),
        ).toBeVisible();
      },
    },
    {
      name: 'no failed attempt',
      fixture: (page) =>
        install(
          page,
          activityHandlers({
            describe: firstTry,
            result: () => ({
              data: done({
                url: 's3://media-uploads/resized/42.webp',
                width: 640,
              }),
            }),
          }),
        ),
      ready: async (page) => {
        await expect(page.locator('[data-state-gate="empty"]')).toContainText(
          'No failed attempts',
        );
      },
    },
    {
      name: 'cancel review',
      fixture: base.fixture,
      ready: async (page) => {
        await page.getByRole('button', { name: 'Review cancel' }).click();
        await expect(
          page.getByRole('button', {
            name: 'Apply plan: Request cancellation',
          }),
        ).toBeVisible();
      },
    },
    {
      // A host that allows either applying the plan or running the action without it.
      name: 'cancel review with a direct path',
      fixture: (page) =>
        install(page, {
          ...activityHandlers({ describe: soon, dispatch: 'direct' }),
          ...planHandlers(accepted),
        }),
      ready: async (page) => {
        await page.getByRole('button', { name: 'Review cancel' }).click();
        await expect(
          page.getByRole('button', {
            name: 'Request cancellation without plan',
          }),
        ).toBeVisible();
        await expect(
          page.getByRole('button', {
            name: 'Apply plan: Request cancellation',
          }),
        ).toBeVisible();
      },
    },
    {
      name: 'completed',
      fixture: (page) =>
        install(
          page,
          activityHandlers({
            describe: completedAfterRetries,
            result: () => ({
              data: done({
                url: 's3://media-uploads/resized/42.webp',
                width: 640,
              }),
            }),
          }),
        ),
      ready: async (page) => {
        await expect(page.getByText('Completed in 1.4 s')).toBeVisible();
        await expect(page.getByRole('group', { name: 'Result' })).toBeVisible();
      },
    },
    {
      name: 'failed',
      fixture: (page) =>
        install(
          page,
          activityHandlers({
            describe: failed,
            result: () => ({
              data: {
                state: 'completed',
                runId: failed().runId,
                outcome: { type: 'failure', failure },
              },
            }),
          }),
        ),
      ready: async (page) => {
        await expect(page.getByText('Failed after 5 attempts')).toBeVisible();
        await expect(
          page.getByRole('region', { name: 'Result', exact: true }),
        ).toContainText('Failed');
      },
    },
    {
      name: 'held back',
      fixture: (page) =>
        install(page, {
          ...activityHandlers({ describe: soon }),
          'connection.capabilities': capabilitiesWith((operation) =>
            operation === 'standalone-activity.reset'
              ? {
                  capability: {
                    state: 'disabled',
                    reason: 'Turned off for this namespace.',
                  },
                }
              : {},
          ),
        }),
      ready: async (page) => {
        await expect(
          page.locator('[data-capability-kind="disabled"]'),
        ).toBeVisible();
      },
    },
    {
      name: 'not enabled',
      fixture: (page) =>
        install(page, {
          ...activityHandlers(),
          'standalone-activity.describe': () => refusal('UNSUPPORTED'),
        }),
      ready: async (page) => {
        await expect(
          page.locator('[data-capability-kind="unsupported"]'),
        ).toBeVisible();
      },
    },
  ],
});

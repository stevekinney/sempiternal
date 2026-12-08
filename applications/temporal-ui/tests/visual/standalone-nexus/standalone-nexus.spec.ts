import { expect, type Page } from '@playwright/test';
import {
  accepted,
  backingOff,
  capabilitiesWith,
  completed,
  describeOperation,
  failed,
  failure,
  operationHandlers,
  path,
  pending,
  planHandlers,
  refusal,
  running,
  runId,
} from '../../fixtures/standalone-nexus/operation.ts';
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

// The prototype's operation: completed, started directly, with no callback.
const base = {
  fixture: (page: Page) =>
    install(page, {
      ...operationHandlers({ describe: completed }),
      ...planHandlers(accepted),
    }),
  ready: async (page: Page) => {
    await expect(page.locator('.cinder-spotlight__value')).toHaveText(
      'Completed in 1.4 s',
    );
    await expect(page.getByRole('group', { name: 'Result' })).toBeVisible();
  },
};

defineStandaloneVisualChecks({
  routeId: 'standalone-nexus',
  path,
  titles: [
    '[standalone-nexus] has no layout problems at 390x844 in light',
    '[standalone-nexus] has no layout problems at 390x844 in dark',
    '[standalone-nexus] has no layout problems at 1280x800 in light',
    '[standalone-nexus] has no layout problems at 1280x800 in dark',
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
            operationHandlers({ describe: completed }),
            'standalone-nexus.describe',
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
      name: 'no history',
      fixture: (page) =>
        install(
          page,
          operationHandlers({
            describe: () => {
              const unscheduled = describeOperation({
                status: 'running',
                state: 'scheduled',
              });
              delete (unscheduled.info.observation as Record<string, unknown>)
                .scheduleTime;
              return unscheduled;
            },
            result: () => ({ data: pending() }),
          }),
        ),
      ready: async (page) => {
        await expect(page.locator('[data-state-gate="empty"]')).toContainText(
          'No history yet',
        );
      },
    },
    {
      name: 'delete review',
      fixture: base.fixture,
      ready: async (page) => {
        await page.getByRole('button', { name: 'Review delete' }).click();
        await expect(
          page.getByRole('button', { name: 'Apply plan: Delete' }),
        ).toBeVisible();
      },
    },
    {
      name: 'running',
      fixture: (page) =>
        install(page, {
          ...operationHandlers({
            describe: running,
            result: () => ({ data: pending() }),
          }),
          ...planHandlers(accepted),
        }),
      ready: async (page) => {
        await expect(
          page.getByRole('region', { name: 'Result', exact: true }),
        ).toContainText('Not yet');
      },
    },
    {
      name: 'cancel review',
      fixture: (page) =>
        install(page, {
          ...operationHandlers({
            describe: running,
            result: () => ({ data: pending() }),
          }),
          ...planHandlers(accepted),
        }),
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
          ...operationHandlers({
            describe: running,
            result: () => ({ data: pending() }),
            dispatch: 'direct',
          }),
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
      name: 'backing off',
      fixture: (page) =>
        install(
          page,
          operationHandlers({
            describe: backingOff,
            result: () => ({ data: pending() }),
          }),
        ),
      ready: async (page) => {
        await expect(
          page.getByText('Last error: "payments handler returned 503"'),
        ).toBeVisible();
      },
    },
    {
      name: 'failed',
      fixture: (page) =>
        install(
          page,
          operationHandlers({
            describe: failed,
            result: () => ({
              data: {
                state: 'completed',
                runId,
                waitStage: 2,
                outcome: { type: 'failure', failure },
              },
            }),
          }),
        ),
      ready: async (page) => {
        await expect(
          page.getByRole('region', { name: 'Result', exact: true }),
        ).toContainText('Failed');
      },
    },
    {
      name: 'held back',
      fixture: (page) =>
        install(page, {
          ...operationHandlers({
            describe: running,
            result: () => ({ data: pending() }),
          }),
          'connection.capabilities': capabilitiesWith((operation) =>
            operation === 'standalone-nexus.terminate'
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
          ...operationHandlers(),
          'standalone-nexus.describe': () => refusal('DISABLED'),
        }),
      ready: async (page) => {
        await expect(
          page.locator('[data-capability-kind="disabled"]'),
        ).toBeVisible();
      },
    },
  ],
});

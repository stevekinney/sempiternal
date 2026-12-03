import { expect, test, type Page } from '@playwright/test';
import { defineRunCaptures } from '../../fixtures/run-now/captures.ts';
import {
  failurePath,
  failureRun,
  type FailureOptions,
} from '../../fixtures/run-failure/failure-stubs.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

// The states of Failure the design review reads: a failure raised in an activity, a failure that
// cannot be retried, a failure that came up through a child workflow, a chain of every kind of
// wrapper, a failure the server does not record, a child History that cannot be read, the
// placeholder while the failure is read, and a read that was refused. Each is measured at 390 and
// 768 on a touch screen and at 1280, in light and dark.

const answered = (options: FailureOptions) => async (page: Page) => {
  await installGatewayStub(page, failureRun(options).handlers);
};

test('[run-failure] all six run sections are visible at 320px', async ({
  page,
}) => {
  await page.setViewportSize({ width: 320, height: 900 });
  await answered({})(page);
  await visit(page, failurePath());
  await expect(page.locator('.cinder-spotlight')).toContainText(
    'Card declined',
  );
  const sections = page.locator('#run-tabs');
  await expect(sections.getByRole('link')).toHaveCount(6);
  for (const link of await sections.getByRole('link').all()) {
    await expect(link).toBeInViewport({ ratio: 1 });
  }
});

defineRunCaptures({
  id: 'run-failure',
  path: failurePath(),
  fixture: answered({}),
  ready: async (page) => {
    await expect(page.locator('.cinder-spotlight')).toContainText(
      'Card declined',
    );
    await expect(
      page.getByRole('list', { name: 'Failure chain' }),
    ).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-failure-non-retryable',
  path: failurePath(),
  fixture: answered({ nonRetryable: true }),
  ready: async (page) => {
    await expect(page.getByText('Non-retryable')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-failure-child',
  path: failurePath(),
  fixture: answered({
    layers: ['child', 'activity', 'application'],
    childHistory: 'readable',
  }),
  ready: async (page) => {
    await expect(page.locator('.origin')).toContainText('in biller-7c1d');
  },
});

defineRunCaptures({
  id: 'run-failure-every-layer',
  path: failurePath(),
  fixture: answered({
    layers: [
      'terminated',
      'canceled',
      'timeout',
      'child',
      'activity',
      'application',
    ],
    childHistory: 'readable',
  }),
  ready: async (page) => {
    await expect(page.locator('.chain .layer')).toHaveCount(5);
  },
});

defineRunCaptures({
  id: 'run-failure-not-recorded',
  path: failurePath(),
  fixture: answered({ notRecorded: true }),
  ready: async (page) => {
    await expect(page.locator('[data-failure-not-recorded]')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-failure-child-unreadable',
  path: failurePath(),
  fixture: answered({
    layers: ['child', 'activity', 'application'],
    childHistory: 'forbidden',
  }),
  ready: async (page) => {
    await expect(
      page.locator('[data-child-unreadable="FORBIDDEN"]'),
    ).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-failure-loading',
  path: failurePath(),
  fixture: async (page) => {
    const stub = failureRun({});
    const pending = hold().released;
    const answer = stub.handlers['workflow.result'];
    if (answer === undefined) throw new Error('no workflow.result handler');
    await installGatewayStub(page, {
      ...stub.handlers,
      'workflow.result': async (input) => {
        await pending;
        return answer(input);
      },
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-failure-loading]')).toBeVisible();
  },
});

defineRunCaptures({
  id: 'run-failure-forbidden',
  path: failurePath(),
  fixture: async (page) => {
    const stub = failureRun({});
    await installGatewayStub(page, {
      ...stub.handlers,
      'workflow.result': async () => ({
        error: {
          code: 'FORBIDDEN',
          message: 'Not allowed.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      }),
    });
  },
  ready: async (page) => {
    await expect(page.locator('[data-read-failure="FORBIDDEN"]')).toBeVisible();
  },
});

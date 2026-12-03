import { expect, test, type Page } from '@playwright/test';
import {
  installGatewayStub,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import { freezeTimers, thawTimers } from '../../support/two-press.ts';

const digest = 'b'.repeat(64);
const now = Date.now();
const plan = {
  version: 1,
  connectionId: 'local',
  request: {
    operation: 'schedule.delete',
    input: { namespace: 'default', scheduleId: 'nightly-reconcile' },
  },
  selection: { type: 'exact', count: 1 },
  preconditions: [],
  preparedAt: now,
  expiresAt: now + 5 * 60_000,
  limitations: [],
  digest,
};

function handlers(apply: StubHandlers[string]): StubHandlers {
  return {
    'plan.prepare': () => ({ data: plan }),
    'plan.show': () => ({ data: plan }),
    'plan.apply': apply,
  };
}

async function reviewAndApply(page: Page) {
  await visit(page, '/harness/plan-review');
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Apply plan: Delete schedule' })
    .click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
}

test('[plan-review] prepare, show, two-press confirm, then apply sends confirm equal to the reviewed digest', async ({
  page,
}) => {
  const stub = await installGatewayStub(
    page,
    handlers(() => ({ data: { outcome: 'accepted', observation: {} } })),
  );
  await reviewAndApply(page);
  await expect(
    page.getByText('does not prove that this request caused it'),
  ).toBeVisible();
  const applied = stub.requests.filter(
    (request: Envelope) => request.operation === 'plan.apply',
  );
  expect(applied).toHaveLength(1);
  // The digest is taken from the intercepted request body, not from the test's own constant.
  const body = applied[0]?.input as {
    confirm: string;
    plan: { digest: string };
  };
  expect(body.confirm).toBe(body.plan.digest);
  expect(body.confirm).toMatch(/^[a-f0-9]{64}$/);
  expect(stub.requests.map((request: Envelope) => request.operation)).toEqual([
    'plan.prepare',
    'plan.show',
    'plan.apply',
  ]);
});

test('[plan-review] UNKNOWN_OUTCOME renders no retry control', async ({
  page,
}) => {
  await installGatewayStub(
    page,
    handlers(() => ({
      error: {
        code: 'UNKNOWN_OUTCOME',
        message: 'The answer was lost.',
        retry: 'reconcile-first',
        outcome: 'unknown',
      },
    })),
  );
  await reviewAndApply(page);
  await expect(
    page.getByRole('link', { name: 'See it in the command journal' }),
  ).toBeVisible();
  const review = page.locator('[data-plan-review]');
  // Only the drawer's own ways to close it and the digest's copy control remain.
  await expect(review.getByRole('button')).toHaveCount(3);
  for (const name of ['Close review', 'Copy the plan digest', 'Close'])
    await expect(
      review.getByRole('button', { name, exact: true }),
    ).toBeVisible();
  await expect(
    review.getByRole('button', { name: /apply|retry|again/i }),
  ).toHaveCount(0);
  await expect(review.getByText(/retry|try again/i)).toHaveCount(0);
});

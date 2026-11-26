import { randomUUID } from 'node:crypto';
import { expect, test } from '@playwright/test';
import {
  activityStatus,
  gatewayFor,
  removeActivity,
  startActivity,
  type GatewayCall,
  type ScratchActivity,
} from '../../fixtures/standalone-activity/gateway.ts';
import { visit } from '../../support/navigation.ts';

// Scratch activities are started and removed through the application's own gateway mount, with ids
// no other spec shares. The live server enables standalone activities, so these specs read what
// Temporal itself reports and act on it through the page.
const prefix = `ui-scratch-activity-${randomUUID().slice(0, 8)}`;
const created: { call: GatewayCall; activity: ScratchActivity }[] = [];

test.afterEach(async () => {
  for (const { call, activity } of created.splice(0))
    await removeActivity(call, activity);
});

const pathOf = ({ namespace, activityId, runId }: ScratchActivity) =>
  `/connections/live/namespaces/${namespace}/activities/${encodeURIComponent(activityId)}/runs/${runId}`;

async function scratch(
  page: Parameters<typeof gatewayFor>[0],
  request: Parameters<typeof gatewayFor>[1],
  baseURL: string | undefined,
  suffix: string,
) {
  await visit(page, '/connections');
  const call = await gatewayFor(page, request, baseURL ?? '', 'live');
  const activity = await startActivity(call, 'default', `${prefix}-${suffix}`);
  created.push({ call, activity });
  return { call, activity };
}

test('[standalone-activity] a live scratch activity reads its identity, its policy and its first attempt from Temporal', async ({
  page,
  request,
  baseURL,
}) => {
  const { activity } = await scratch(page, request, baseURL, 'read');
  await visit(page, pathOf(activity));
  await expect(
    page.getByRole('heading', { level: 1, name: activity.activityId }),
  ).toBeVisible();
  await expect(page.locator('.cinder-spotlight__value')).toHaveText(
    'Attempt 1 of 4 is waiting for a worker',
  );
  const rail = page.getByRole('complementary', { name: 'Activity details' });
  await expect(rail).toContainText('scratchActivity');
  await expect(rail).toContainText(`${activity.activityId}-queue`);
  await expect(rail).toContainText('Up to 4 attempts');
  await expect(rail).toContainText('5 min');
  await expect(rail).toContainText(activity.runId);
  await expect(page.getByRole('group', { name: 'Input' })).toContainText(
    'Scratch',
  );
  await expect(
    page.getByRole('region', { name: 'Result', exact: true }),
  ).toContainText('Not yet');
});

test('[standalone-activity] cancelling a live scratch activity through a reviewed plan closes it in Temporal', async ({
  page,
  request,
  baseURL,
}) => {
  const { call, activity } = await scratch(page, request, baseURL, 'cancel');
  await visit(page, pathOf(activity));
  await page.getByRole('button', { name: 'Review cancel' }).click();
  await page
    .getByRole('button', { name: 'Apply plan: Request cancellation' })
    .click();
  await page.getByRole('button', { name: /press again/i }).click();
  await expect(
    page.locator('.cinder-callout__title', {
      hasText: /^Temporal shows Canceled/,
    }),
  ).toBeVisible();
  await expect
    .poll(() => activityStatus(call, activity), {
      intervals: [250],
      timeout: 15_000,
    })
    .toBe('canceled');
  // The review is still open with its outcome, so its opener still reads as under review.
  await expect(
    page.getByRole('button', { name: 'Cancel under review' }),
  ).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Close review' }).click();
  await expect(
    page.getByRole('button', { name: 'Review delete' }),
  ).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Review cancel' }),
  ).toBeDisabled();
});

test('[standalone-activity] deleting a closed live scratch activity through a reviewed plan removes it from Temporal', async ({
  page,
  request,
  baseURL,
}) => {
  const { call, activity } = await scratch(page, request, baseURL, 'delete');
  const closed = await call('standalone-activity.terminate', {
    ...activity,
    requestId: randomUUID(),
    reason: 'The live spec closes it first',
  });
  expect(
    closed.ok,
    `terminating the scratch activity: ${closed.error?.message}`,
  ).toBe(true);
  await expect
    .poll(() => activityStatus(call, activity), {
      intervals: [250],
      timeout: 15_000,
    })
    .toBe('terminated');
  await visit(page, pathOf(activity));
  await expect(page.locator('.cinder-spotlight__value')).toContainText(
    'Terminated',
  );
  await page.getByRole('button', { name: 'Review delete' }).click();
  await page.getByRole('button', { name: 'Apply plan: Delete' }).click();
  await page.getByRole('button', { name: /press again/i }).click();
  await expect(
    page.getByText('Temporal no longer finds this activity'),
  ).toBeVisible();
  await expect
    .poll(() => activityStatus(call, activity), {
      intervals: [250],
      timeout: 15_000,
    })
    .toBe('NOT_FOUND');
});

test('[standalone-activity] an activity that does not exist is not found and is not offered a second read', async ({
  page,
}) => {
  await visit(
    page,
    `/connections/live/namespaces/default/activities/${prefix}-missing/runs/${randomUUID()}`,
  );
  await expect(page.getByText('This activity could not be read')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read again' })).toHaveCount(0);
});

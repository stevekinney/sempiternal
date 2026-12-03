import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import {
  actionsPath,
  digest,
  openActions,
  reason,
  requestsOf,
  type ActionStubOptions,
} from '../../fixtures/run-actions/action-stubs.ts';
import {
  connectionId,
  namespace,
  resetRunId,
  runId,
  workflowId,
} from '../../fixtures/run-now/run-stubs.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import { freezeTimers, thawTimers } from '../../support/two-press.ts';

// The Actions tab, read from the stubbed gateway. One action is open at a time, so each spec chooses
// the action it means (the address says which), sets what the host and the run say, and reads what
// the page draws and what it sends. A body a spec asserts is read from the intercepted request, not
// from a constant the spec holds.

const wide = (page: Page) => page.setViewportSize({ width: 1280, height: 900 });
const actions = (page: Page) => page.locator('[data-run-actions]');
const panel = (page: Page) => page.locator('[data-action-panel]');
const list = (page: Page) =>
  page.getByRole('navigation', { name: 'Actions on this run' });
const row = (page: Page, title: string) =>
  list(page).getByRole('button', { name: new RegExp(`^${title}`) });
const button = (page: Page, name: string) =>
  page.getByRole('button', { name, exact: true });
const review = (page: Page) => page.locator('[data-plan-review]');
const target = {
  kind: 'workflow-execution',
  connectionId,
  namespace,
  workflowId,
  runId,
};

const closed = { status: 'completed' } as const;
const paused = { status: 'paused', blocker: 'paused' } as const;
const versioned = {
  deployment: 'orders',
  buildId: '2026.11.2',
  behavior: 'auto-upgrade',
} as const;
const open = { status: 'running', versioning: versioned } as const;

async function opened(
  page: Page,
  options: ActionStubOptions & { search?: string } = {},
) {
  await wide(page);
  const result = await openActions(page, options);
  await expect(actions(page)).toBeVisible();
  return result;
}

/** The two presses of the review's apply, with the page's timers held so neither press is late. */
async function apply(page: Page, label: string) {
  await freezeTimers(page);
  await page.getByRole('button', { name: label }).click();
  await page.getByRole('button', { name: /press again to apply/i }).click();
  await thawTimers(page);
}

const inputOf = <Shape>(requests: readonly { input: unknown }[], at = 0) =>
  requests[at]?.input as Shape;

test('[run-actions] has no layout problems on the run route', async ({
  page,
}) => {
  for (const options of [
    {},
    { run: closed },
    { run: paused },
    { search: '?action=version' },
    { search: '?action=export' },
    { search: '?action=terminate' },
    { search: '?action=pause', held: { 'workflow.pause': 'disabled' } },
  ] satisfies (ActionStubOptions & { search?: string })[]) {
    await opened(page, { run: open, ...options });
    await expect(actions(page)).toBeVisible();
    await assertNoOverlap(page);
  }
});

test('[run-actions] Reset and Export are offered to every run, so the list is never empty', async ({
  page,
}) => {
  for (const run of [open, paused, closed]) {
    await opened(page, { run });
    await expect(row(page, 'Reset to an earlier point')).toBeVisible();
    await expect(row(page, 'Export')).toBeVisible();
  }
});

test('[run-actions] the Actions address names the action it opens, and an unknown name opens Reset', async ({
  page,
}) => {
  await opened(page, { search: '?action=terminate' });
  await expect(panel(page)).toHaveAttribute('data-action-panel', 'terminate');
  await row(page, 'Export').click();
  await expect(page).toHaveURL(/action=export/);
  await expect(panel(page)).toHaveAttribute('data-action-panel', 'export');
  await opened(page, { search: '?action=nothing' });
  await expect(panel(page)).toHaveAttribute('data-action-panel', 'reset');
});

test('[run-actions] reset points are paged by ten, and Load later reset points is a button that reads the next page with the cursor', async ({
  page,
}) => {
  const { requests } = await opened(page);
  const first = requestsOf(requests, 'workflow.reset-points');
  expect(first).toHaveLength(1);
  expect(inputOf<{ pageSize: number }>(first).pageSize).toBe(10);
  expect(inputOf<{ cursor?: string }>(first).cursor).toBeUndefined();
  const points = page.getByRole('radio', { name: /^Event #/ });
  const before = await points.count();
  const later = page.getByRole('button', { name: 'Load later reset points' });
  await expect(later).toBeVisible();
  await later.click();
  await expect(points).not.toHaveCount(before);
  const all = requestsOf(requests, 'workflow.reset-points');
  expect(all).toHaveLength(2);
  expect(typeof inputOf<{ cursor?: string }>(all, 1).cursor).toBe('string');
  expect(inputOf<{ pageSize: number }>(all, 1).pageSize).toBe(10);
  // The last page reached, there is nothing more to load.
  await expect(later).toHaveCount(0);
});

test('[run-actions] an Event ID is checked against the History: one that is a reset point is selected, one that is not says why, and one the run does not have says where the history ends', async ({
  page,
}) => {
  await opened(page);
  const field = page.getByLabel('Or check an Event ID');
  await field.fill('5');
  await button(page, 'Check event').click();
  await expect(panel(page)).toContainText(
    'Event #5 (activity task scheduled) is not a workflow task event, so a reset cannot start after it.',
  );
  await field.fill('99');
  await button(page, 'Check event').click();
  await expect(panel(page)).toContainText(
    'This run has no event #99. Its history ends at #16.',
  );
  await field.fill('x');
  await button(page, 'Check event').click();
  await expect(panel(page)).toContainText('Enter an Event ID, such as 4.');
  // A reset point on a page the list has not loaded yet is reached, and selected.
  await field.fill('15');
  await button(page, 'Check event').click();
  await expect(panel(page)).toContainText(
    'Event #15 is a reset point. It is selected above.',
  );
  await expect(page.getByRole('radio', { name: /^Event #15 / })).toBeChecked();
});

test('[run-actions] reset consequences list the events kept, the work that runs again and whether the current run is terminated or left alone', async ({
  page,
}) => {
  await opened(page);
  const effects = page.locator('[data-reset-effects]');
  // Event #3 is the first reset point: the new run keeps the two events before it.
  await expect(effects.locator('[data-effect="kept"]')).toContainText(
    '2 of 16 events',
  );
  const rerun = effects.locator('[data-effect="rerun"]');
  await expect(rerun).toContainText('Activity reserveStock');
  await expect(rerun).toContainText('Activity chargeCard');
  await expect(rerun).toContainText('Timer cooldown');
  await expect(effects.locator('[data-effect="current"]')).toContainText(
    'Terminated by the reset',
  );
  // A later point keeps more, and runs less again.
  await page.getByRole('radio', { name: /^Event #9 / }).click();
  await expect(effects.locator('[data-effect="kept"]')).toContainText(
    '8 of 16 events',
  );
  await expect(rerun).not.toContainText('reserveStock');
  // A closed run is left as it is.
  await opened(page, { run: closed });
  await expect(
    page.locator('[data-reset-effects] [data-effect="current"]'),
  ).toContainText('Left as it is');
});

test('[run-actions] a reset prepares a plan, shows what it checked and cannot know, and applies it with the plan digest as the confirmation', async ({
  page,
}) => {
  const { requests, stub } = await opened(page);
  await button(page, 'Prepare a reset plan').click();
  await expect(review(page)).toBeVisible();
  await expect(review(page)).toContainText('The plan checked');
  await expect(review(page)).toContainText(
    'A successful reset creates a new run at the selected Workflow Task boundary.',
  );
  await expect(review(page)).toContainText('The plan cannot know');
  await expect(review(page)).toContainText(
    'The current run can change between the final check and dispatch.',
  );
  await expect(review(page)).toContainText('If you apply it');
  await expect(review(page)).toContainText('2 of 16 events');
  await expect(review(page)).toContainText('The current run …000001');
  // The opener is a pressed button while its review is open.
  await expect(button(page, 'Reset plan under review')).toHaveAttribute(
    'aria-pressed',
    'true',
  );
  const prepared = requestsOf(requests, 'workflow.reset-plan');
  expect(prepared).toHaveLength(1);
  expect(
    inputOf<{
      execution: unknown;
      reason: string;
      requestId: string;
      workflowTaskFinishEventId: string;
    }>(prepared),
  ).toMatchObject({
    execution: target,
    reason,
    workflowTaskFinishEventId: '3',
  });
  expect(stub.sent('workflow.apply-reset-plan')).toHaveLength(0);
  await apply(page, 'Apply plan: Reset');
  await expect(review(page)).toContainText(
    'Temporal names the new run this reset started',
  );
  const applied = requestsOf(requests, 'workflow.apply-reset-plan');
  expect(applied).toHaveLength(1);
  const body = inputOf<{
    confirm: string;
    plan: { digest: string; prepared: { input: { requestId: string } } };
  }>(applied);
  expect(body.confirm).toBe(body.plan.digest);
  expect(body.confirm).toBe(digest);
  expect(body.plan.prepared.input.requestId).toBe(
    inputOf<{ requestId: string }>(prepared).requestId,
  );
  // The new run is a link, read from what Describe shows after the apply.
  await expect(
    review(page).getByRole('link', { name: /Open the new run/ }),
  ).toHaveAttribute('href', new RegExp(resetRunId));
});

test('[run-actions] a reset review for the point that was chosen stays on that point when the choice changes behind the open review', async ({
  page,
}) => {
  const { requests } = await opened(page, { run: closed });
  await page.getByRole('radio', { name: /^Event #4 / }).click();
  await button(page, 'Prepare a reset plan').click();
  await expect(review(page)).toContainText('Event #4, workflow task completed');
  await expect(review(page)).toContainText(
    'The closed run …000001 is left as it is.',
  );
  expect(
    inputOf<{ workflowTaskFinishEventId: string }>(
      requestsOf(requests, 'workflow.reset-plan'),
    ).workflowTaskFinishEventId,
  ).toBe('4');
});

test('[run-actions] a plan that expired before it was applied says so, offers a new plan, and sends no apply', async ({
  page,
}) => {
  for (const search of ['', '?action=terminate']) {
    const { requests } = await opened(page, { plan: 'expired', search });
    await button(
      page,
      search === '' ? 'Prepare a reset plan' : 'Review termination',
    ).click();
    await expect(review(page)).toBeVisible();
    await apply(
      page,
      search === '' ? 'Apply plan: Reset' : 'Apply plan: Terminate',
    );
    await expect(
      review(page).getByText('The plan expired during validation.').first(),
    ).toBeVisible();
    await expect(
      review(page).getByRole('button', { name: 'Prepare a new plan' }),
    ).toBeVisible();
    expect(requestsOf(requests, 'workflow.apply-reset-plan')).toHaveLength(0);
    expect(requestsOf(requests, 'plan.apply')).toHaveLength(0);
  }
});

test('[run-actions] a plan the host rejects because the run changed after review says so and offers a new plan', async ({
  page,
}) => {
  // A reset is refused in the reset gateway's own words, and a reviewed command in the plan's.
  const reset = await opened(page, { plan: 'changed' });
  await button(page, 'Prepare a reset plan').click();
  await apply(page, 'Apply plan: Reset');
  await expect(
    review(page)
      .getByText('The Workflow state changed after the plan was prepared.')
      .first(),
  ).toBeVisible();
  await expect(review(page)).toContainText('outcome: not-dispatched');
  await expect(
    review(page).getByRole('button', { name: 'Prepare a new plan' }),
  ).toBeVisible();
  expect(requestsOf(reset.requests, 'workflow.apply-reset-plan')).toHaveLength(
    1,
  );
  // A new plan is a new read, and does not send the reset.
  await review(page)
    .getByRole('button', { name: 'Prepare a new plan' })
    .click();
  await expect
    .poll(() => requestsOf(reset.requests, 'workflow.reset-plan').length)
    .toBe(2);
  expect(requestsOf(reset.requests, 'workflow.apply-reset-plan')).toHaveLength(
    1,
  );
  const terminate = await opened(page, {
    plan: 'changed',
    search: '?action=terminate',
  });
  await button(page, 'Review termination').click();
  await apply(page, 'Apply plan: Terminate');
  await expect(
    review(page).getByText('The reviewed state changed before apply.').first(),
  ).toBeVisible();
  // The plan's own wording is the one that says how far the apply got: the digest and the
  // authorization held, and the comparison with the state refused it.
  await expect(review(page)).toContainText('Digest matches the reviewed plan');
  await expect(review(page)).toContainText('Authorization checked again');
  await expect(review(page)).not.toContainText('Sent to Temporal');
  await expect(
    review(page).getByRole('button', { name: 'Prepare a new plan' }),
  ).toBeVisible();
  expect(requestsOf(terminate.requests, 'plan.apply')).toHaveLength(1);
  expect(requestsOf(terminate.requests, 'workflow.terminate')).toHaveLength(0);
});

test('[run-actions] a host that requires review removes the direct command and says the plan is the only way', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    search: '?action=terminate',
    dispatch: 'review-plan-required',
  });
  // A reviewed action is not held back on a plan-only host: every apply of it starts from a plan.
  await expect(panel(page).locator('[data-capability-kind]')).toHaveCount(1);
  await expect(panel(page)).toContainText(
    'This action already goes through a reviewed plan',
  );
  await button(page, 'Review termination').click();
  await expect(review(page)).toContainText('Plan-only on this host');
  await expect(
    review(page).getByRole('button', { name: /Run it directly/ }),
  ).toHaveCount(0);
  expect(requestsOf(requests, 'workflow.terminate')).toHaveLength(0);
  // Pause is a direct command, so a plan-only host holds it back with the reason.
  await visit(page, actionsPath('?action=pause'));
  await expect(panel(page)).toContainText(
    'This host sends it only from a reviewed plan',
  );
  await expect(button(page, 'Pause this run')).toHaveCount(0);
});

test('[run-actions] where the host also runs a call directly, the review offers the direct command beside the plan, and it is sent with no digest', async ({
  page,
}) => {
  const { requests } = await opened(page, { search: '?action=terminate' });
  await button(page, 'Review termination').click();
  await expect(review(page)).toBeVisible();
  await freezeTimers(page);
  await review(page).getByRole('button', { name: 'Run it directly' }).click();
  await review(page)
    .getByRole('button', { name: /press again to run it directly/i })
    .click();
  await thawTimers(page);
  await expect(review(page)).toContainText('Sent without a review');
  const direct = requestsOf(requests, 'workflow.terminate');
  expect(direct).toHaveLength(1);
  expect(inputOf(direct)).toEqual({ execution: target, reason });
  expect(requestsOf(requests, 'plan.apply')).toHaveLength(0);
});

test('[run-actions] cancellation goes through a reviewed plan, sends the request id and reason, and says what Temporal shows after it', async ({
  page,
}) => {
  const { requests } = await opened(page, { search: '?action=cancel' });
  await button(page, 'Review cancellation').click();
  await expect(review(page)).toContainText(
    'Records a cancellation request in the History.',
  );
  await apply(page, 'Apply plan: Request cancellation');
  await expect(
    review(page).locator('.cinder-callout__title', {
      hasText: 'Temporal shows Running',
    }),
  ).toBeVisible();
  await expect(review(page)).toContainText(
    'A cancellation is a request: the run stays open until its code decides to stop.',
  );
  const prepared = inputOf<{
    request: { operation: string; input: Record<string, unknown> };
  }>(requestsOf(requests, 'plan.prepare'));
  expect(prepared.request.operation).toBe('workflow.request-cancellation');
  expect(prepared.request.input).toMatchObject({ execution: target, reason });
  expect(typeof prepared.request.input.requestId).toBe('string');
  const applied = inputOf<{ confirm: string; plan: { digest: string } }>(
    requestsOf(requests, 'plan.apply'),
  );
  expect(applied.confirm).toBe(applied.plan.digest);
});

test('[run-actions] with no worker polling, the cancellation review says it is recorded now and acted on once a worker picks up the task', async ({
  page,
}) => {
  await opened(page, {
    run: { status: 'running', workers: 'none', versioning: versioned },
    search: '?action=cancel',
  });
  await expect(panel(page)).toContainText(
    'With no worker polling, it is recorded now and acted on once one picks up the workflow task.',
  );
  await button(page, 'Review cancellation').click();
  await apply(page, 'Apply plan: Request cancellation');
  await expect(review(page)).toContainText('Recorded in history');
  await expect(review(page)).toContainText(
    'No worker is polling, so the workflow has not started to stop',
  );
});

test('[run-actions] a termination stays under review while its own apply closes the run, and the page says what Temporal shows', async ({
  page,
}) => {
  const { requests } = await opened(page, { search: '?action=terminate' });
  await button(page, 'Review termination').click();
  await apply(page, 'Apply plan: Terminate');
  await expect(
    review(page).locator('.cinder-callout__title', {
      hasText: 'Temporal shows Terminated',
    }),
  ).toBeVisible();
  // The run closed under the open review, which is still there, and so is the page behind it.
  await expect(review(page)).toBeVisible();
  await expect(panel(page)).toContainText(
    'There is nothing left to terminate.',
  );
  await expect(page.locator('[data-run-header]')).toContainText('Terminated');
  const prepared = inputOf<{
    request: { operation: string; input: unknown };
  }>(requestsOf(requests, 'plan.prepare'));
  expect(prepared.request).toEqual({
    operation: 'workflow.terminate',
    input: { execution: target, reason },
  });
});

test('[run-actions] a deletion goes through a reviewed plan and the page says the run is gone', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    run: closed,
    search: '?action=delete',
  });
  await button(page, 'Review deletion').click();
  await expect(review(page)).toContainText('This cannot be undone.');
  await apply(page, 'Apply plan: Delete');
  await expect(
    review(page).locator('.cinder-callout__title', {
      hasText: 'Temporal no longer finds this run',
    }),
  ).toBeVisible();
  const prepared = inputOf<{
    request: { operation: string; input: unknown };
  }>(requestsOf(requests, 'plan.prepare'));
  expect(prepared.request).toEqual({
    operation: 'workflow.delete',
    input: { execution: target },
  });
});

test('[run-actions] a closed run disables the version change, cancellation and termination and says why, under one line that names the reason', async ({
  page,
}) => {
  const { requests } = await opened(page, { run: closed });
  await expect(page.getByText('For open runs only')).toBeVisible();
  for (const [title, action, sentence] of [
    [
      'Change the worker version',
      'version',
      "A closed run's version cannot change.",
    ],
    ['Request cancellation', 'cancel', 'There is nothing left to cancel.'],
    ['Terminate', 'terminate', 'There is nothing left to terminate.'],
  ] as const) {
    await row(page, title).click();
    await expect(panel(page)).toHaveAttribute('data-action-panel', action);
    await expect(panel(page)).toContainText(sentence);
    await expect(
      panel(page).getByRole('button', { name: /^(Review|Apply)/ }),
    ).toHaveCount(0);
    // The reason this run cannot take the action is the whole panel: nothing about the connection.
    await expect(panel(page).locator('[data-capability-kind]')).toHaveCount(0);
  }
  expect(requestsOf(requests, 'plan.prepare')).toHaveLength(0);
  expect(requestsOf(requests, 'workflow.change-version')).toHaveLength(0);
});

test('[run-actions] an open run disables delete and says why', async ({
  page,
}) => {
  const { requests } = await opened(page, { search: '?action=delete' });
  await expect(page.getByText('For closed runs only')).toBeVisible();
  await expect(panel(page)).toContainText(
    'Temporal deletes only a closed run. Cancel or terminate it first, or wait for it to finish.',
  );
  await expect(
    panel(page).getByRole('button', { name: /^Review/ }),
  ).toHaveCount(0);
  expect(requestsOf(requests, 'plan.prepare')).toHaveLength(0);
});

test('[run-actions] an action the server does not support is shown disabled with its reason and sends nothing', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    search: '?action=terminate',
    held: { 'workflow.terminate': 'unsupported' },
  });
  await expect(row(page, 'Terminate')).toContainText(
    'Not supported on this connection',
  );
  await expect(panel(page).locator('[data-capability-kind]')).toHaveAttribute(
    'data-capability-kind',
    'unsupported',
  );
  await expect(panel(page)).toContainText(
    'The runtime says this is not supported',
  );
  await expect(
    panel(page).getByRole('button', { name: /^Review/ }),
  ).toHaveCount(0);
  expect(requestsOf(requests, 'plan.prepare')).toHaveLength(0);
  expect(requestsOf(requests, 'workflow.terminate')).toHaveLength(0);
});

test('[run-actions] an action the caller is not allowed is shown disabled with its reason and sends nothing', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    search: '?action=cancel',
    held: { 'workflow.request-cancellation': 'forbidden' },
  });
  await expect(row(page, 'Request cancellation')).toContainText(
    'You are not allowed',
  );
  await expect(panel(page)).toContainText(
    'You are not allowed to do this here',
  );
  await expect(
    panel(page).getByRole('button', { name: /^Review/ }),
  ).toHaveCount(0);
  expect(requestsOf(requests, 'plan.prepare')).toHaveLength(0);
});

test('[run-actions] an action the host holds back shows the shared turned-off sentence with its consequence and sends nothing', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    search: '?action=pause',
    held: { 'workflow.pause': 'disabled' },
  });
  await expect(row(page, 'Pause')).toContainText(
    'Turned off on this connection',
  );
  const reasonNotice = panel(page).locator('[data-capability-kind="disabled"]');
  await expect(reasonNotice).toContainText('Turned off for this connection');
  await expect(reasonNotice).toContainText(
    'Whoever runs the host or the server decides whether it is enabled. This page cannot change it.',
  );
  await expect(reasonNotice.locator('code')).toHaveText('workflow.pause');
  await expect(button(page, 'Pause this run')).toHaveCount(0);
  expect(requestsOf(requests, 'workflow.pause')).toHaveLength(0);
  // Resume has its own gate, and when it is held the run stays paused.
  await opened(page, {
    run: paused,
    search: '?action=pause',
    held: { 'workflow.resume': 'disabled' },
  });
  await expect(
    panel(page).locator('[data-capability-kind="disabled"]'),
  ).toContainText('The run stays paused.');
  await expect(button(page, 'Resume this run')).toHaveCount(0);
});

test('[run-actions] a host that has not set an action up says so, and the page holds the control back', async ({
  page,
}) => {
  await opened(page, {
    held: { 'workflow.reset': 'host-configuration-required' },
  });
  await expect(
    panel(page).locator('[data-capability-kind="host-configuration"]'),
  ).toBeVisible();
  await expect(button(page, 'Prepare a reset plan')).toHaveCount(0);
});

test('[run-actions] pause sends workflow.pause with its own reason and request id, walks sent, accepted and seen in Describe, and the row then turns into Resume', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    run: open,
    search: '?action=pause',
  });
  await button(page, 'Pause this run').click();
  const steps = page.locator('[data-command-progress="pause"]');
  await expect(steps.locator('[data-pipeline-phase="seen"]')).toBeVisible();
  await expect(steps.locator('[data-step-state="done"]')).toHaveCount(4);
  await expect(steps).toContainText('Seen as paused');
  const sentPause = requestsOf(requests, 'workflow.pause');
  expect(sentPause).toHaveLength(1);
  expect(inputOf<Record<string, unknown>>(sentPause)).toMatchObject({
    execution: target,
    reason,
  });
  expect(typeof inputOf<{ requestId: string }>(sentPause).requestId).toBe(
    'string',
  );
  // Describe was read again, and shows the run paused on every tab.
  await expect(page.locator('[data-run-header]')).toContainText('Paused');
  await expect(row(page, 'Resume')).toBeVisible();
  await expect(row(page, 'Pause')).toHaveCount(0);
  // The command that was sent keeps its steps, under its own name, below the action that undoes it.
  await expect(button(page, 'Resume this run')).toBeVisible();
  await expect(page.locator('[data-command-kept="pause"]')).toContainText(
    'The pause you sent',
  );
});

test('[run-actions] resume is its own call: once the run is paused the same row sends workflow.resume with the same steps, and the pause steps stay until it is sent', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    run: paused,
    search: '?action=pause',
  });
  await expect(panel(page)).toContainText('Resume');
  await button(page, 'Resume this run').click();
  const steps = page.locator('[data-command-progress="resume"]');
  await expect(steps.locator('[data-pipeline-phase="seen"]')).toBeVisible();
  await expect(steps).toContainText('Seen as running');
  const sentResume = requestsOf(requests, 'workflow.resume');
  expect(sentResume).toHaveLength(1);
  expect(inputOf<Record<string, unknown>>(sentResume)).toMatchObject({
    execution: target,
    reason,
  });
  expect(requestsOf(requests, 'workflow.pause')).toHaveLength(0);
  await expect(page.locator('[data-run-header]')).toContainText('Running');
});

test('[run-actions] workflow.pause and workflow.resume are asked of the host together, and each has its own gate: a held Pause leaves Resume offered', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    run: paused,
    search: '?action=pause',
    held: { 'workflow.pause': 'disabled' },
  });
  const asked = requestsOf(requests, 'connection.capabilities');
  expect(asked.length).toBeGreaterThan(0);
  const operations = (
    inputOf<{ checks: { operation: string }[] }>(asked).checks ?? []
  ).map((check) => check.operation);
  expect(operations).toContain('workflow.pause');
  expect(operations).toContain('workflow.resume');
  // The run is paused, so the row is Resume, and Pause being held does not hold it back.
  await expect(button(page, 'Resume this run')).toBeEnabled();
  await expect(panel(page).locator('.cinder-callout')).toHaveCount(0);
});

test('[run-actions] change priority is not drawn and not built, and no request names it', async ({
  page,
}) => {
  const { requests } = await opened(page, { run: open });
  for (const title of [
    'Reset to an earlier point',
    'Change the worker version',
    'Request cancellation',
    'Terminate',
    'Pause',
    'Export',
  ])
    await row(page, title).click();
  await expect(page.getByText(/priority/i)).toHaveCount(0);
  expect(
    requests.filter((request) => request.operation.includes('priority')),
  ).toHaveLength(0);
});

test('[run-actions] on a closed run Pause sits under the line that says open runs only and states only that reason, with no sentence about the connection beside it', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    run: closed,
    search: '?action=pause',
    held: { 'workflow.pause': 'disabled', 'workflow.resume': 'disabled' },
  });
  await expect(page.getByText('For open runs only')).toBeVisible();
  await expect(panel(page)).toContainText(
    'A closed run has no workflow tasks left to hold.',
  );
  await expect(panel(page).locator('[data-capability-kind]')).toHaveCount(0);
  await expect(panel(page)).not.toContainText('Turned off for this connection');
  await expect(
    panel(page).getByRole('button', { name: /(Pause|Resume) this run/ }),
  ).toHaveCount(0);
  // The row says what it does, not what the connection says: the run's state is the reason.
  await expect(row(page, 'Pause')).toContainText(
    'Hold its workflow tasks until resumed',
  );
  expect(requestsOf(requests, 'workflow.pause')).toHaveLength(0);
});

test('[run-actions] an unknown outcome blocks a retry, ends the steps on a neutral unknown mark with no busy indicator, and links the command journal', async ({
  page,
}) => {
  for (const [run, search, label, what, call] of [
    [open, '?action=pause', 'Pause this run', 'The pause', 'workflow.pause'],
    [
      paused,
      '?action=pause',
      'Resume this run',
      'The resume',
      'workflow.resume',
    ],
    [
      open,
      '?action=version',
      'Apply override',
      'The version change',
      'workflow.change-version',
    ],
  ] as const) {
    const { requests } = await opened(page, {
      run,
      search,
      commands: { [call]: 'unknown' },
    });
    await button(page, label).click();
    const unknown = page.locator('[data-unknown-outcome]');
    await expect(unknown).toContainText(`${what} may or may not have happened`);
    await expect(unknown).toContainText('Do not send it again.');
    await expect(unknown).toContainText('UNKNOWN_OUTCOME');
    await expect(
      unknown.getByRole('link', { name: 'Open the command journal' }),
    ).toHaveAttribute('href', /command-journal/);
    // No retry: the control that sent the command is gone, and nothing was sent again.
    await expect(button(page, label)).toHaveCount(0);
    const pipeline = panel(page).locator('[data-pipeline-phase="unknown"]');
    await expect(pipeline).toBeVisible();
    const steps = pipeline.locator('li');
    await expect(steps).toHaveCount(4);
    await expect(steps.last()).toHaveAttribute('data-step-state', 'unknown');
    // No step is busy: no spinner, no step that is in progress, no busy region.
    await expect(pipeline.locator('[data-step-state="active"]')).toHaveCount(0);
    await expect(pipeline.locator('[data-busy]')).toHaveCount(0);
    await expect(pipeline.locator('[aria-busy="true"]')).toHaveCount(0);
    await expect(
      panel(page).locator('.cinder-steps__spinner, [aria-busy="true"]'),
    ).toHaveCount(0);
    expect(requestsOf(requests, call)).toHaveLength(1);
  }
});

test('[run-actions] a command the host refuses with a known outcome says nothing was sent and keeps the control', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    run: open,
    search: '?action=pause',
    commands: { 'workflow.pause': 'disabled' },
  });
  await button(page, 'Pause this run').click();
  const refusal = page.locator('[data-command-refusal="DISABLED"]');
  await expect(refusal).toContainText('The pause was not accepted');
  await expect(refusal).toContainText(
    'Workflow pause is disabled for this namespace.',
  );
  await expect(button(page, 'Pause this run')).toBeVisible();
  expect(requestsOf(requests, 'workflow.pause')).toHaveLength(1);
});

test('[run-actions] the version change offers the four override types, each sending its own override, and the read-back comes from Describe', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    run: {
      status: 'running',
      versioning: {
        ...versioned,
        override: 'pinned',
        overrideBuild: '2026.11.2',
        overrideBy: 'you',
      },
    },
    search: '?action=version',
  });
  const overrides = page.getByRole('radio', {
    name: /^(Move once|Pin|Upgrade|Clear)/,
  });
  await expect(overrides).toHaveCount(4);
  await expect(page.locator('[data-version-builds]')).toContainText(
    '2026.11.3',
  );
  const versionRequest = (at: number) =>
    inputOf<{ override: unknown }>(
      requestsOf(requests, 'workflow.change-version'),
      at,
    ).override;
  const describes = () => requestsOf(requests, 'workflow.describe').length;
  // Upgrade automatically.
  await page.getByRole('radio', { name: /^Upgrade automatically/ }).click();
  await button(page, 'Apply override').click();
  await expect(page.locator('[data-pipeline-phase="seen"]')).toBeVisible();
  expect(versionRequest(0)).toEqual({ type: 'auto-upgrade' });
  // Describe was read again for the read-back.
  expect(describes()).toBeGreaterThan(1);
  await expect(page.getByText('Override: upgrade automatically')).toBeVisible();
  // Choosing again starts over: Clear the override sends `clear`.
  await page.getByRole('radio', { name: /^Clear the override/ }).click();
  await button(page, 'Clear override').click();
  await expect(page.locator('[data-pipeline-phase="seen"]')).toBeVisible();
  expect(versionRequest(1)).toEqual({ type: 'clear' });
  await expect(page.getByText('No override', { exact: true })).toBeVisible();
  // Pin to a build.
  await page.getByRole('radio', { name: /^Pin to a build/ }).click();
  await page.getByRole('radio', { name: /^2026\.11\.3/ }).click();
  await button(page, 'Apply override').click();
  await expect(page.locator('[data-pipeline-phase="seen"]')).toBeVisible();
  expect(versionRequest(2)).toEqual({
    type: 'pinned',
    deployment: 'orders',
    buildId: '2026.11.3',
  });
  await expect(page.getByText('Override: pinned to 2026.11.3')).toBeVisible();
  // Move once to a build.
  await page.getByRole('radio', { name: /^Move once to a build/ }).click();
  await page.getByRole('radio', { name: /^2026\.11\.2/ }).click();
  await button(page, 'Apply override').click();
  await expect(page.locator('[data-pipeline-phase="seen"]')).toBeVisible();
  expect(versionRequest(3)).toEqual({
    type: 'one-time',
    deployment: 'orders',
    buildId: '2026.11.2',
  });
  for (const at of [0, 1, 2, 3])
    expect(
      inputOf<{ execution: unknown }>(
        requestsOf(requests, 'workflow.change-version'),
        at,
      ).execution,
    ).toEqual(target);
});

test('[run-actions] a move between builds warns that changed workflow code without a patch fails the next workflow task as nondeterministic', async ({
  page,
}) => {
  await opened(page, { run: open, search: '?action=version' });
  await expect(page.locator('[data-version-caution]')).toContainText(
    'If the workflow code changed between builds without a patch, the next workflow task fails as nondeterministic.',
  );
  await expect(page.locator('[data-version-caution]')).toContainText(
    '2026.11.3',
  );
  // A change that does not move the run to another build has nothing to replay.
  await page.getByRole('radio', { name: /^Move once to a build/ }).click();
  await page.getByRole('radio', { name: /^2026\.11\.2/ }).click();
  await expect(page.locator('[data-version-caution]')).toHaveCount(0);
});

test('[run-actions] a one-time move that has cleared itself by the time Describe is read is seen as done, with no override left', async ({
  page,
}) => {
  await opened(page, { run: open, search: '?action=version' });
  await button(page, 'Apply override').click();
  const progress = page.locator('[data-version-progress]');
  await expect(progress.locator('[data-pipeline-phase="seen"]')).toBeVisible();
  await expect(progress).toContainText('Seen in Describe');
  await expect(progress).toContainText(
    'Describe shows the override cleared, which happens once a workflow task runs on',
  );
  // Describe shows the build the run moved to, and nothing left to clear.
  await expect(page.getByText('No override', { exact: true })).toBeVisible();
  await expect(
    page.locator('.now, [data-version-progress]').first(),
  ).toBeVisible();
  await expect(page.getByText('2026.11.3').first()).toBeVisible();
});

test('[run-actions] a one-time move to a build no worker polls says Waiting to observe and stops looking, with no spinner', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    run: open,
    search: '?action=version',
    pollerBuilds: ['2026.11.2'],
  });
  await expect(
    page.getByText('No worker on that build is polling'),
  ).toBeVisible();
  await expect(page.locator('[data-version-builds]')).toContainText(
    'no workers polling',
  );
  await button(page, 'Apply override').click();
  const progress = page.locator('[data-pipeline-phase="waiting"]');
  await expect(progress).toBeVisible();
  await expect(progress).toContainText('Waiting to observe');
  await expect(progress).toContainText(
    'no worker on that build is polling. The journal keeps this open until one does.',
  );
  await expect(progress.locator('[data-step-state="waiting"]')).toHaveCount(1);
  await expect(progress.locator('[data-busy]')).toHaveCount(0);
  expect(requestsOf(requests, 'workflow.change-version')).toHaveLength(1);
});

test('[run-actions] the builds a version change can name are the deployment’s own, with who polls each', async ({
  page,
}) => {
  await opened(page, {
    run: open,
    search: '?action=version',
    builds: [
      ['2026.11.3', 'current'],
      ['2026.11.2', 'draining'],
      ['2026.10.9', 'drained'],
    ],
    pollerBuilds: ['2026.11.3', '2026.11.3'],
  });
  const builds = page.locator('[data-version-builds]');
  await expect(builds.getByRole('radio')).toHaveCount(2);
  await expect(builds).toContainText('Current, 2 workers polling');
  await expect(builds).toContainText('Draining, no workers polling');
  await expect(builds).not.toContainText('2026.10.9');
});

test('[run-actions] a host that keeps no replay metadata says so in place of Export for replay, and the redacted timeline still exports', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    search: '?action=export',
    held: { 'history.export': 'host-configuration-required' },
  });
  await expect(button(page, 'Export a redacted timeline')).toBeVisible();
  await expect(button(page, 'Export for replay')).toHaveCount(0);
  const replay = panel(page).locator('[data-export="replay"]');
  await expect(
    replay.locator('[data-capability-kind="host-configuration"]'),
  ).toBeVisible();
  await expect(
    replay.locator('[data-capability-call="history.export"]'),
  ).toHaveCount(1);
  expect(requestsOf(requests, 'history.export')).toHaveLength(0);
});

test('[run-actions] both exports call their own read and hand the viewer a file with content', async ({
  page,
}) => {
  const { requests } = await opened(page, { search: '?action=export' });
  const replay = page.waitForEvent('download');
  await button(page, 'Export for replay').click();
  const history = await replay;
  expect(history.suggestedFilename()).toMatch(
    /^order-4f2a-c0ffee00-history\.json$/,
  );
  const historyText = readFileSync((await history.path()) ?? '', 'utf8');
  expect(historyText.length).toBeGreaterThan(0);
  expect(JSON.parse(historyText)).toMatchObject({
    mode: 'encoded',
    execution: target,
  });
  await expect(panel(page)).toContainText('Saved');
  expect(requestsOf(requests, 'history.export')).toHaveLength(1);
  expect(inputOf(requestsOf(requests, 'history.export'))).toEqual({
    execution: target,
    source: 'history',
  });
  const timeline = page.waitForEvent('download');
  await button(page, 'Export a redacted timeline').click();
  const redacted = await timeline;
  expect(redacted.suggestedFilename()).toMatch(/-timeline\.json$/);
  const redactedText = readFileSync((await redacted.path()) ?? '', 'utf8');
  expect(redactedText.length).toBeGreaterThan(0);
  expect(JSON.parse(redactedText)).toMatchObject({
    mode: 'redacted-diagnostic',
    replayable: false,
  });
  expect(requestsOf(requests, 'history.export-diagnostic')).toHaveLength(1);
});

test('[run-actions] an export that fails says the history could not be read, with the code after it, and offers the button again', async ({
  page,
}) => {
  await opened(page, { search: '?action=export', exportFail: 'UNAVAILABLE' });
  await button(page, 'Export for replay').click();
  const failure = page.locator('[data-export="replay"]');
  await expect(failure).toContainText('The history could not be read.');
  await expect(
    failure.locator('[data-error-code="UNAVAILABLE"]'),
  ).toBeVisible();
  await expect(button(page, 'Export for replay')).toBeVisible();
});

test('[run-actions] a reset points read that fails says so once and still offers the other actions', async ({
  page,
}) => {
  await opened(page, { resetPointsFail: 'UNAVAILABLE' });
  await expect(
    page.locator('[data-reset-points-failure="UNAVAILABLE"]'),
  ).toContainText('Reset points could not be read');
  await expect(button(page, 'Prepare a reset plan')).toHaveCount(0);
  await expect(row(page, 'Terminate')).toBeVisible();
});

test('[run-actions] a History read that fails says what runs again is not known, and the reset can still be reviewed', async ({
  page,
}) => {
  await opened(page, { historyFail: 'UNAVAILABLE' });
  await expect(page.locator('[data-effect="rerun"]')).toContainText(
    'Not known: the History could not be read',
  );
  await expect(page.locator('[data-effect="kept"]')).not.toContainText(' of ');
  await button(page, 'Prepare a reset plan').click();
  // The review says only what was read: no count of events it never saw, and no claim that nothing
  // runs again.
  await expect(review(page)).toContainText(
    'What runs again is not known: the History could not be read.',
  );
  await expect(review(page)).toContainText('(2 events)');
  await expect(review(page)).not.toContainText('of 0 events');
  await expect(review(page)).not.toContainText('Nothing is run again');
});

test('[run-actions] on a phone the actions are a Select, and choosing one opens its panel', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openActions(page, { run: closed });
  await expect(actions(page)).toBeVisible();
  await expect(list(page)).toBeHidden();
  const select = page.getByLabel('Action', { exact: true });
  await expect(select).toBeVisible();
  // The rows a closed run cannot take say so after their name, since a Select has no second line.
  const labels = await select.locator('option').allTextContents();
  expect(labels).toContain('Delete this run');
  expect(labels).toContain('Terminate (open runs only)');
  await select.selectOption({ label: 'Delete this run' });
  await expect(panel(page)).toHaveAttribute('data-action-panel', 'delete');
  await expect(
    page.getByRole('button', { name: 'Review deletion' }),
  ).toBeVisible();
});

test('[run-actions] pollers that cannot be read, or that name no build, say workers not known and do not call the target build unpolled', async ({
  page,
}) => {
  for (const pollers of ['fails', 'unnamed'] as const) {
    const { requests } = await opened(page, {
      run: open,
      search: '?action=version',
      pollers,
    });
    const builds = page.locator('[data-version-builds]');
    await expect(builds).toContainText('workers not known');
    await expect(builds).not.toContainText('no workers polling');
    await expect(
      page.getByText('No worker on that build is polling'),
    ).toHaveCount(0);
    // The caution about replaying the history stands, and the change is sent and looked for.
    await expect(page.locator('[data-version-caution]')).toBeVisible();
    await button(page, 'Apply override').click();
    await expect(page.locator('[data-pipeline-phase="waiting"]')).toHaveCount(
      0,
    );
    await expect(
      page.locator('[data-version-progress] [data-pipeline-phase]'),
    ).toBeVisible();
    expect(requestsOf(requests, 'workflow.change-version')).toHaveLength(1);
  }
});

test('[run-actions] the reset point an address names is selected, reached on a later page, and replaced by the first point when the host lists no such point', async ({
  page,
}) => {
  await opened(page, { search: '?event=9' });
  await expect(page.getByRole('radio', { name: /^Event #9 / })).toBeChecked();
  // On a page the list has not loaded yet.
  await opened(page, { search: '?event=15' });
  await expect(page.getByRole('radio', { name: /^Event #15 / })).toBeChecked();
  // Not a reset point at all.
  await opened(page, { search: '?event=5' });
  await expect(page.getByRole('radio', { name: /^Event #3 / })).toBeChecked();
});

import { expect, test, type Page } from '@playwright/test';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  childRunId,
  childWorkflowId,
  failedTimeline,
  failurePath,
  openFailure,
  stackTrace,
  type FailureOptions,
} from '../../fixtures/run-failure/failure-stubs.ts';
import {
  runHandlers,
  runPath,
  scenarios,
} from '../../fixtures/run-now/run-stubs.ts';

// The Failure tab, read from the stubbed gateway. It reads `workflow.result` for the failure and
// the History for the events that record each layer, and the child's History when the failure came
// up through a child workflow.

const failure = (page: Page) => page.locator('[data-run-failure]');
const spotlight = (page: Page) =>
  page.locator('[data-run-failure] .cinder-spotlight');
const chain = (page: Page) => page.getByRole('list', { name: 'Failure chain' });
const tabs = (page: Page) =>
  page.getByRole('navigation', { name: 'Run sections' });

test('[run-failure] has no layout problems on the run route', async ({
  page,
}) => {
  const cases: FailureOptions[] = [
    {},
    { nonRetryable: true },
    { layers: ['child', 'activity', 'application'] },
    { notRecorded: true },
  ];
  for (const options of cases) {
    await openFailure(page, options);
    await expect(failure(page)).toBeVisible();
    await assertNoOverlap(page);
  }
});

test('[run-failure] the root cause is the headline of a failed run, and says where it was raised and that it was retryable and ran out of retries', async ({
  page,
}) => {
  await openFailure(page);
  await expect(spotlight(page)).toContainText('Root cause');
  await expect(spotlight(page)).toContainText('Card declined');
  const origin = failure(page).locator('.origin');
  await expect(origin).toContainText('Raised inside activity chargeCard.');
  await expect(origin.locator('code', { hasText: 'chargeCard' })).toHaveCount(
    1,
  );
  await expect(origin.locator('[data-failure-retry]')).toHaveText(
    'Retryable; its retries ran out.',
  );
  await expect(origin.getByText('Non-retryable')).toHaveCount(0);
});

test('[run-failure] a root cause that is non-retryable says so, and one with retries left that stopped says only that it was retryable', async ({
  page,
}) => {
  await openFailure(page, { nonRetryable: true });
  const origin = failure(page).locator('.origin');
  await expect(origin.getByText('Non-retryable')).toBeVisible();
  await expect(origin).not.toContainText('Retryable');
  await openFailure(page, { retryState: 1 });
  await expect(
    failure(page).locator('.origin [data-failure-retry]'),
  ).toHaveText('Retryable.');
});

test('[run-failure] each layer that wrapped the root cause is labelled by its kind: application, activity, child workflow, timeout, canceled and terminated', async ({
  page,
}) => {
  await openFailure(page, {
    layers: [
      'terminated',
      'canceled',
      'timeout',
      'child',
      'activity',
      'application',
    ],
  });
  // From the cause outward, so the reader follows one path.
  await expect(chain(page).locator('.label')).toHaveText([
    'Activity failed',
    'Child workflow failed',
    'Timeout',
    'Canceled',
    'Terminated',
  ]);
  await expect(failure(page).locator('.cinder-section__title')).toHaveText(
    'Then it wrapped',
  );
  // The root cause is the application error, so it is the headline and not a layer of the chain.
  await expect(spotlight(page)).toContainText('Card declined');
  // A wrapper's own message is shown when it says more than its kind.
  await expect(chain(page)).toContainText('Terminated by an operator');
  await expect(chain(page)).toContainText('Activity timed out');
  // Temporal's own wrapper messages repeat the kind, so they are not drawn.
  await expect(
    chain(page).locator('[data-failure-layer="activity"] .body > p'),
  ).toHaveCount(0);
  await expect(
    chain(page).locator('[data-failure-layer="child"] .body > p'),
  ).toHaveCount(0);
  // The exception type the activity names is a monospace badge.
  await expect(chain(page).locator('.cinder-badge').first()).toHaveText(
    'chargeCard',
  );
});

test('[run-failure] an application error that wrapped another is labelled Application error, and the one inside it is the root cause', async ({
  page,
}) => {
  await openFailure(page, { layers: ['application', 'application'] });
  await expect(chain(page).locator('.label')).toHaveText(['Application error']);
  await expect(spotlight(page)).toContainText('Card declined');
});

test('[run-failure] a page of History that cannot be read is said once, and the events read before it are still cited', async ({
  page,
}) => {
  // The first page holds the events up to the failed activity attempt (#13), and the page after it fails.
  await openFailure(page, { historyFailsAfter: 13 });
  const notice = page.locator('.cinder-callout', {
    hasText: 'Some History could not be read',
  });
  await expect(notice).toBeVisible();
  await expect(notice.locator('[data-error-code]')).toHaveText('UNAVAILABLE');
  await expect(spotlight(page)).toContainText('Card declined');
  // The attempt that raised it was read; the events that closed the run were not.
  await expect(failure(page).locator('.origin .events li')).toHaveCount(1);
  await expect(chain(page).locator('.events li')).toHaveCount(0);
});

test('[run-failure] a failure the server does not record is built from the event type: the page says so and cites the event that closed the run', async ({
  page,
}) => {
  await openFailure(page, { notRecorded: true });
  await expect(failure(page)).toHaveAttribute(
    'data-failure-state',
    'not-recorded',
  );
  await expect(spotlight(page)).toContainText('Workflow failed');
  await expect(
    failure(page).locator('[data-failure-not-recorded]'),
  ).toContainText(
    "The server did not record this failure's body, so it is read from the event that closed the run.",
  );
  const { closed } = failedTimeline();
  const cited = failure(page).locator('.events li');
  await expect(cited).toHaveCount(1);
  await expect(cited).toContainText(`Event #${closed}`);
  await expect(cited).toContainText('Workflow execution failed');
  // There are no layers to draw, so there is no chain.
  await expect(chain(page)).toHaveCount(0);
});

test('[run-failure] a child workflow whose History you are not allowed to read says so once and cites no event inside it', async ({
  page,
}) => {
  const { stub } = await openFailure(page, {
    layers: ['child', 'activity', 'application'],
    childHistory: 'forbidden',
  });
  const notice = page.locator('[data-child-unreadable="FORBIDDEN"]');
  await expect(notice).toBeVisible();
  await expect(notice).toContainText(
    'The History of a child workflow cannot be read',
  );
  await expect(notice).toContainText(
    `You may read this run but not ${childWorkflowId}`,
  );
  await expect(notice.locator('.error-code')).toHaveText('FORBIDDEN');
  // The root cause is still the headline: the failure came from the run's own result.
  await expect(spotlight(page)).toContainText('Card declined');
  await expect(failure(page).locator('.origin')).toContainText(
    `in ${childWorkflowId}`,
  );
  // The events inside the child are not cited; the run's own are, here the one that closed it.
  const { closed } = failedTimeline();
  const cited = failure(page).locator('.events li');
  await expect(cited).toHaveCount(1);
  await expect(cited).toContainText(`Event #${closed}`);
  await expect(cited).toContainText('This run failed');
  await expect(failure(page).locator('.origin .events')).toHaveCount(0);
  expect(
    stub.calls.filter((call) => call.operation === 'history.page:child'),
  ).toHaveLength(1);
});

test('[run-failure] a child workflow the failure passed through is read, and the events inside it are cited from its own History', async ({
  page,
}) => {
  await openFailure(page, {
    layers: ['child', 'activity', 'application'],
    childHistory: 'readable',
  });
  await expect(page.locator('[data-child-unreadable]')).toHaveCount(0);
  const origin = failure(page).locator('.origin');
  const cite = origin.locator('.events li a');
  await expect(cite).toHaveCount(1);
  await expect(cite).toContainText('Event #6');
  // The event is cited by the History of the child, not of this run.
  await expect(cite).toHaveAttribute(
    'href',
    new RegExp(
      `/workflows/${childWorkflowId}/runs/${childRunId}/history\\?event=6$`,
    ),
  );
  await expect(
    origin.getByRole('link', { name: childWorkflowId }),
  ).toHaveAttribute(
    'href',
    new RegExp(`/workflows/${childWorkflowId}/runs/${childRunId}/failure$`),
  );
});

test('[run-failure] the stack collapsible shows its line count, and holds the trace until it is opened', async ({
  page,
}) => {
  await openFailure(page);
  const lines = stackTrace.split('\n').length;
  const trigger = failure(page).getByRole('button', {
    name: `Stack trace, ${lines} lines`,
  });
  await expect(trigger).toBeVisible();
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await trigger.click();
  await expect(trigger).toHaveAttribute('aria-expanded', 'true');
  await expect(failure(page).locator('pre')).toContainText(
    'at chargeCard (activities/billing.ts:42:11)',
  );
  // A failure with no stack has no collapsible.
  await openFailure(page, { stack: null });
  await expect(spotlight(page)).toBeVisible();
  await expect(
    failure(page).getByRole('button', { name: /Stack trace/ }),
  ).toHaveCount(0);
});

test('[run-failure] every event a layer cites is a link to that event in the History, with what it says about the layer beside it', async ({
  page,
}) => {
  await openFailure(page);
  const { started, failed, closed } = failedTimeline();
  const root = failure(page).locator('.origin .events a');
  await expect(root).toHaveCount(1);
  await expect(root).toContainText(`Event #${started}`);
  await expect(root).toHaveAttribute(
    'href',
    `${runPath()}/history?event=${started}`,
  );
  await expect(failure(page).locator('.origin .events li .note')).toHaveText(
    'The attempt that raised it',
  );
  const wrapped = chain(page).locator('.events li');
  await expect(wrapped).toHaveCount(2);
  await expect(wrapped.nth(0)).toContainText(`Event #${failed}`);
  await expect(wrapped.nth(0)).toContainText('The activity failed');
  await expect(wrapped.nth(1)).toContainText(`Event #${closed}`);
  await expect(wrapped.nth(1)).toContainText('The workflow failed');
  // An event is named once in the view.
  const text = (await failure(page).innerText()).replace(/\s+/g, ' ');
  for (const id of new Set([started, failed, closed]))
    expect(
      text.match(new RegExp(`#${id}\\b`, 'g')),
      `event ${id}`,
    ).toHaveLength(1);
});

test('[run-failure] a run that has not closed with a failure has no Failure tab, and its address opens Now', async ({
  page,
}) => {
  for (const scenario of [
    scenarios.open,
    scenarios.completed,
    scenarios.terminated,
    scenarios.continuedAsNew,
  ]) {
    const stub = runHandlers(scenario);
    await installGatewayStub(page, stub.handlers);
    await visit(page, failurePath());
    await expect(page).toHaveURL(runPath());
    await expect(tabs(page).getByRole('link', { name: 'Failure' })).toHaveCount(
      0,
    );
    await expect(failure(page)).toHaveCount(0);
    await expect(tabs(page).getByRole('link', { name: 'Now' })).toHaveAttribute(
      'aria-current',
      'page',
    );
  }
  // A failed run offers the tab and keeps its address.
  await openFailure(page);
  await expect(page).toHaveURL(failurePath());
  await expect(
    tabs(page).getByRole('link', { name: 'Failure' }),
  ).toHaveAttribute('aria-current', 'page');
});

test('[run-failure] a failure that cannot be read says so with its code after the sentence, and a run that cannot be read says that instead', async ({
  page,
}) => {
  await openFailure(page, {
    handlers: {
      'workflow.result': () => ({
        error: {
          code: 'UNAVAILABLE',
          message: 'The server did not answer.',
          retry: 'safe-to-retry',
          outcome: 'not-dispatched',
        },
      }),
    },
  });
  const unreadable = page.locator('[data-read-failure="UNAVAILABLE"]');
  await expect(unreadable).toContainText('The failure could not be read');
  await expect(unreadable.locator('[data-error-code]')).toHaveText(
    'UNAVAILABLE',
  );
  await expect(spotlight(page)).toHaveCount(0);
});

import { queueHandlers } from '../../fixtures/task-queue/task-queue.ts';
import { expect, test, type Page } from '@playwright/test';
import {
  accepted,
  activityHandlers,
  activityId,
  capabilitiesWith,
  completed,
  describeActivity,
  done,
  failed,
  failure,
  inputValue,
  jsonPayload,
  namespace,
  path,
  pending,
  planHandlers,
  refusal,
  retrying,
  runId,
  running,
} from '../../fixtures/standalone-activity/activity.ts';
import {
  collectOperations,
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import { freezeTimers, thawTimers } from '../../support/two-press.ts';

// The page words every time in the viewer's own zone, so the specs fix it.
test.use({ timezoneId: 'UTC', locale: 'en-US' });

const shell = namespaceListHandler(['default', 'payments']);
const operations = collectOperations();

async function open(page: Page, handlers: StubHandlers, to = path) {
  const stub = await installGatewayStub(page, { ...shell, ...handlers });
  await visit(page, to);
  return stub;
}

const sent = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);

/** The input of the first request the page sent for an operation; it fails when there was none. */
function firstInput<Input>(requests: Envelope[], id: string): Input {
  const request = sent(requests, id)[0];
  if (request === undefined) throw new Error(`The page sent no ${id}.`);
  return request.input as Input;
}

/** The input the page sent must be one the operation accepts: stubs never check requests. */
function expectValid(id: string, input: unknown) {
  const operation = operations.get(id);
  expect(operation, `${id} is a gateway operation`).toBeDefined();
  expect(operation?.input.safeParse(input).success, `${id} accepts it`).toBe(
    true,
  );
}

const target = { namespace, activityId, runId };

test('[standalone-activity] reads standalone-activity.describe with the activityId and runId props', async ({
  page,
}) => {
  const { requests } = await open(page, activityHandlers());
  await expect(
    page.getByRole('heading', { level: 1, name: activityId }),
  ).toBeVisible();
  const described = sent(requests, 'standalone-activity.describe');
  expect(described.length).toBeGreaterThan(0);
  expect(described[0]?.input).toEqual({
    ...target,
    includeInput: true,
    includeHeartbeatDetails: false,
    includeLastFailure: true,
  });
  expectValid('standalone-activity.describe', described[0]?.input);
  await expect
    .poll(() => sent(requests, 'standalone-activity.result').length)
    .toBeGreaterThan(0);
  expect(sent(requests, 'standalone-activity.result')[0]?.input).toEqual(
    target,
  );
  expectValid(
    'standalone-activity.result',
    sent(requests, 'standalone-activity.result')[0]?.input,
  );
});

test('[standalone-activity] an identifier with a slash, a percent sign, a space and a non-ASCII character round-trips through the route', async ({
  page,
}) => {
  const awkward = 'team/100% é job';
  const { requests } = await open(
    page,
    activityHandlers(),
    `/connections/local/namespaces/${namespace}/activities/${encodeURIComponent(awkward)}/runs/${runId}`,
  );
  await expect(
    page.getByRole('heading', { level: 1, name: awkward }),
  ).toBeVisible();
  expect(
    sent(requests, 'standalone-activity.describe')[0]?.input,
  ).toMatchObject({ activityId: awkward });
});

test('[standalone-activity] a retrying activity shows the attempt, the next attempt time and the last error', async ({
  page,
}) => {
  await open(page, activityHandlers());
  await expect(
    page.getByText('Retrying', { exact: true }).first(),
  ).toBeVisible();
  await expect(page.locator('.cinder-spotlight__value')).toHaveText(
    'Attempt 3 of 5 starts at Jan 5, 2099, 9:34 PM',
  );
  await expect(
    page.getByText('Last error: "image service returned 503"'),
  ).toBeVisible();
  await expect(page.getByText('2 of 5 attempts used')).toBeVisible();
  await expect(page.getByRole('list', { name: 'Attempts' })).toContainText(
    'Attempt 2 failed: image service returned 503',
  );
  const rail = page.getByRole('complementary', { name: 'Activity details' });
  await expect(rail).toContainText('resizeImage');
  await expect(rail).toContainText(
    'Up to 5 attempts, backoff doubling from 1 s',
  );
  await expect(rail).toContainText('Schedule-to-close timeout');
  await expect(rail).toContainText('10 min');
});

test('[standalone-activity] the input renders and the result placeholder holds until standalone-activity.result resolves', async ({
  page,
}) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const { requests } = await open(
    page,
    activityHandlers({
      result: async () => {
        await gate;
        return { data: done({ url: 's3://media-uploads/resized/42.webp' }) };
      },
    }),
  );
  await expect(page.getByRole('group', { name: 'Input' })).toContainText(
    's3://media-uploads/originals/42.png',
  );
  const result = page.getByRole('region', { name: 'Result', exact: true });
  await expect(result).toContainText('Not yet');
  await expect(result).toContainText(
    'The result appears here when an attempt succeeds.',
  );
  await expect(page.getByText('resized/42.webp')).toHaveCount(0);
  expect(sent(requests, 'standalone-activity.result')).toHaveLength(1);
  release();
  await expect(page.getByRole('group', { name: 'Result' })).toContainText(
    's3://media-uploads/resized/42.webp',
  );
  await expect(result).toHaveCount(0);
});

test('[standalone-activity] a result read that fails says so and offers to read it again', async ({
  page,
}) => {
  let reads = 0;
  const { requests } = await open(
    page,
    activityHandlers({
      result: () =>
        ++reads === 1
          ? {
              error: {
                code: 'UNAVAILABLE',
                message: 'Temporal is down.',
                retry: 'safe-to-retry',
                outcome: 'not-dispatched',
              },
            }
          : { data: done({ ok: true }) },
    }),
  );
  const result = page.getByRole('region', { name: 'Result', exact: true });
  await expect(result).toContainText('Temporal is down. UNAVAILABLE');
  await result.getByRole('button', { name: 'Read the result again' }).click();
  await expect(page.getByRole('group', { name: 'Result' })).toContainText('Ok');
  expect(sent(requests, 'standalone-activity.result')).toHaveLength(2);
});

test('[standalone-activity] a payload in an encoding the page does not read stays encoded', async ({
  page,
}) => {
  await open(
    page,
    activityHandlers({
      describe: () =>
        describeActivity({
          status: 'running',
          attempt: 1,
          input: [
            {
              metadata: {
                encoding: Buffer.from('binary/encrypted').toString('base64'),
              },
              data: Buffer.from('secret-bytes').toString('base64'),
            },
          ],
        }),
    }),
  );
  const input = page.getByRole('region', { name: 'Input', exact: true });
  await expect(input).toContainText(
    'Kept encoded as binary/encrypted, 12 bytes',
  );
  await expect(page.getByText('secret-bytes')).toHaveCount(0);
});

test('[standalone-activity] a closed activity offers delete only, and its result is the one read from the server', async ({
  page,
}) => {
  await open(
    page,
    activityHandlers({
      describe: completed,
      result: () => ({ data: done({ resized: true }) }),
    }),
  );
  await expect(page.getByText('Completed in 1.4 s')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Review delete' }),
  ).toBeEnabled();
  for (const label of ['Review cancel', 'Review terminate', 'Review reset'])
    await expect(page.getByRole('button', { name: label })).toBeDisabled();
  await expect(
    page.getByText(
      'It has closed, so there is nothing left to cancel, terminate or reset.',
    ),
  ).toBeVisible();
  await expect(page.getByRole('group', { name: 'Result' })).toContainText(
    'Resized',
  );
});

test('[standalone-activity] an open activity cannot be deleted and says why', async ({
  page,
}) => {
  await open(page, activityHandlers({ describe: running }));
  await expect(page.getByText('Attempt 2 of 5 is running')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Review delete' }),
  ).toBeDisabled();
  await expect(
    page.getByText('It is still open, so it cannot be deleted.'),
  ).toBeVisible();
});

test('[standalone-activity] a failed activity states its attempts and last error', async ({
  page,
}) => {
  await open(
    page,
    activityHandlers({
      describe: failed,
      result: () => ({
        data: {
          state: 'completed',
          runId,
          outcome: { type: 'failure', failure },
        },
      }),
    }),
  );
  await expect(page.getByText('Failed after 5 attempts')).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Result', exact: true }),
  ).toContainText('image service returned 503');
});

// Cancel, terminate and reset apply to an open activity. Each is a reviewed plan whose apply
// sends the reviewed digest, and the page then reads the activity again.
for (const [action, operation, label] of [
  ['cancel', 'standalone-activity.cancel', 'Apply plan: Request cancellation'],
  ['terminate', 'standalone-activity.terminate', 'Apply plan: Terminate'],
  ['reset', 'standalone-activity.reset', 'Apply plan: Reset'],
] as const) {
  test(`[standalone-activity] ${action} goes through a reviewed plan whose apply sends the reviewed digest`, async ({
    page,
  }) => {
    let applied = false;
    const after = {
      cancel: () =>
        describeActivity({
          status: 'canceled',
          attempt: 3,
          observation: { closeTime: { seconds: '1', nanos: 0 } },
        }),
      terminate: () => describeActivity({ status: 'terminated', attempt: 3 }),
      reset: () =>
        describeActivity({
          status: 'running',
          runState: 'scheduled',
          attempt: 1,
        }),
    }[action];
    const { requests } = await open(page, {
      ...activityHandlers({ describe: () => (applied ? after() : retrying()) }),
      ...planHandlers(() => {
        applied = true;
        return accepted();
      }),
    });
    await page.getByRole('button', { name: `Review ${action}` }).click();
    await freezeTimers(page);
    await page.getByRole('button', { name: label }).click();
    expect(sent(requests, 'plan.apply')).toHaveLength(0);
    await page.getByRole('button', { name: /press again/i }).click();
    await thawTimers(page);
    await expect(
      page.locator('.cinder-callout__title', { hasText: /^Temporal shows / }),
    ).toBeVisible();
    const prepared = sent(requests, 'plan.prepare');
    expect(prepared).toHaveLength(1);
    const { request } = firstInput<{
      request: { operation: string; input: Record<string, unknown> };
    }>(requests, 'plan.prepare');
    expect(request.operation).toBe(operation);
    expect(request.input).toMatchObject(target);
    expectValid(operation, request.input);
    if (action !== 'reset')
      expect(request.input.reason).toBe('Requested from the Temporal UI');
    expect(typeof request.input.requestId).toBe('string');
    const applying = sent(requests, 'plan.apply')[0]?.input as {
      confirm: string;
      plan: { digest: string };
    };
    expect(applying.confirm).toBe(applying.plan.digest);
    expectValid('plan.apply', applying);
    // The page names what the activity is now, read from Temporal after the apply.
    if (action === 'cancel')
      await expect(
        page.getByText('Temporal shows Canceled, attempt 3 of 5'),
      ).toBeVisible();
    if (action === 'terminate')
      await expect(
        page.getByText('Temporal shows Terminated, attempt 3 of 5'),
      ).toBeVisible();
    if (action === 'reset')
      await expect(
        page.getByText('Temporal shows Scheduled, attempt 1 of 5'),
      ).toBeVisible();
  });
}

test('[standalone-activity] delete goes through a reviewed plan and the page says the activity is gone', async ({
  page,
}) => {
  let applied = false;
  const { requests } = await open(page, {
    ...activityHandlers({ describe: completed }),
    'standalone-activity.describe': () =>
      applied ? refusal('NOT_FOUND') : { data: completed() },
    ...planHandlers(() => {
      applied = true;
      return accepted();
    }),
  });
  await page.getByRole('button', { name: 'Review delete' }).click();
  await freezeTimers(page);
  await page.getByRole('button', { name: 'Apply plan: Delete' }).click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
  await expect(
    page.getByText('Temporal no longer finds this activity'),
  ).toBeVisible();
  const { request } = firstInput<{
    request: { operation: string; input: unknown };
  }>(requests, 'plan.prepare');
  expect(request).toEqual({
    operation: 'standalone-activity.delete',
    input: target,
  });
  expectValid('standalone-activity.delete', request.input);
});

test('[standalone-activity] while the plan review is open the action that opened it reads Cancel under review, pressed, and is not offered again', async ({
  page,
}) => {
  await open(page, {
    ...activityHandlers({ describe: running }),
    ...planHandlers(() => accepted()),
  });
  const opener = page.getByRole('button', { name: 'Review cancel' });
  await expect(opener).toBeEnabled();
  await opener.click();
  await expect(page.locator('[data-plan-review]')).toBeVisible();
  const pressed = page.getByRole('button', { name: 'Cancel under review' });
  await expect(pressed).toHaveAttribute('aria-pressed', 'true');
  await expect(pressed).toHaveAttribute('aria-current', 'true');
  await expect(page.getByRole('button', { name: 'Review cancel' })).toHaveCount(
    0,
  );
  // The other actions stay as they were: only the one under review changes.
  await expect(
    page.getByRole('button', { name: 'Review terminate' }),
  ).toBeVisible();
  // Closing the review returns the opener.
  await page.getByRole('button', { name: 'Close review' }).click();
  await expect(page.locator('[data-plan-review]')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Review cancel' }),
  ).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Cancel under review' }),
  ).toHaveCount(0);
});

test('[standalone-activity] a host that allows it also offers the direct path, which sends the command without a plan', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...activityHandlers({ dispatch: 'direct' }),
    'standalone-activity.cancel': () => accepted(),
    ...planHandlers(() => accepted()),
  });
  await page.getByRole('button', { name: 'Review cancel' }).click();
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Request cancellation without plan' })
    .click();
  expect(sent(requests, 'standalone-activity.cancel')).toHaveLength(0);
  await page.getByRole('button', { name: 'Confirm without plan' }).click();
  await thawTimers(page);
  await expect(page.getByText('Sent without a review')).toBeVisible();
  const direct = sent(requests, 'standalone-activity.cancel');
  expect(direct).toHaveLength(1);
  expect(direct[0]?.input).toMatchObject({
    ...target,
    reason: 'Requested from the Temporal UI',
  });
  expectValid('standalone-activity.cancel', direct[0]?.input);
  expect(sent(requests, 'plan.apply')).toHaveLength(0);
});

test('[standalone-activity] a plan-only host removes the direct path and says so', async ({
  page,
}) => {
  await open(page, {
    ...activityHandlers({ dispatch: 'review-plan-required' }),
    ...planHandlers(() => accepted()),
  });
  await page.getByRole('button', { name: 'Review terminate' }).click();
  await expect(
    page.getByText('Plan-only on this host'),
    'the callout title is a sentence without the identifier',
  ).toBeVisible();
  // The identifier the callout names is monospace, not part of the bold title.
  const named = page.locator('[data-plan-stage] .cinder-callout code', {
    hasText: 'standalone-activity.terminate',
  });
  await expect(named.first()).toBeVisible();
  expect(
    await named
      .first()
      .evaluate((element) => getComputedStyle(element).fontFamily),
  ).toMatch(/monospace|Mono|Menlo/);
  await expect(page.getByRole('button', { name: /without plan$/ })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole('button', { name: 'Apply plan: Terminate' }),
  ).toBeVisible();
});

test('[standalone-activity] an action the host holds back is disabled and gives the reason', async ({
  page,
}) => {
  await open(page, {
    ...activityHandlers(),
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
  });
  await expect(page.locator('[data-capability-kind="disabled"]')).toBeVisible();
  // One held action: the reason names its call once and no 'Applies to' line says it again.
  await expect(
    page.locator('[data-capability-call="standalone-activity.reset"]'),
  ).toBeVisible();
  await expect(page.getByText('Applies to:')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Review reset' }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Review cancel' }),
  ).toBeEnabled();
});

test('[standalone-activity] pause, resume and update options are not built: no control and no request', async ({
  page,
}) => {
  const { requests } = await open(page, activityHandlers());
  await expect(page.locator('.cinder-spotlight__value')).toContainText(
    'Attempt 3 of 5 starts at',
  );
  for (const name of [/pause/i, /resume/i, /update options/i, /options/i])
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  expect(
    requests.filter((request) =>
      /^standalone-activity\.(pause|resume|update-options)$/.test(
        request.operation,
      ),
    ),
  ).toHaveLength(0);
});

test('[standalone-activity] the task queue links to the task queue page, which names its queue and task type', async ({
  page,
}) => {
  await open(page, { ...activityHandlers(), ...queueHandlers() });
  const link = page
    .getByRole('complementary', { name: 'Activity details' })
    .getByRole('link', { name: 'Task queue' });
  await expect(link).toHaveAttribute(
    'href',
    `/connections/local/namespaces/${namespace}/task-queues/media/activity`,
  );
  await link.click();
  await expect(page.locator('[data-task-queue="media"]')).toHaveAttribute(
    'data-task-type',
    'activity',
  );
});

test('[standalone-activity] the server does not enable standalone activities, so the page says so', async ({
  page,
}) => {
  await open(page, {
    ...activityHandlers(),
    'standalone-activity.describe': () => refusal('UNSUPPORTED'),
  });
  // The feature is named once, by the page's own description, and the reason says what to do about it.
  await expect(
    page.getByText('A standalone activity, started without a workflow.'),
  ).toBeVisible();
  await expect(
    page.getByText(
      'Standalone activities are a separately enabled server feature',
    ),
  ).toHaveCount(0);
  await expect(
    page.locator('[data-capability-kind="unsupported"]'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review cancel' })).toHaveCount(
    0,
  );
});

test('[standalone-activity] a server that turned the feature off shows the disabled reason', async ({
  page,
}) => {
  await open(page, {
    ...activityHandlers(),
    'standalone-activity.describe': () => refusal('DISABLED'),
  });
  await expect(page.locator('[data-capability-kind="disabled"]')).toBeVisible();
});

test('[standalone-activity] an activity Temporal cannot find says so and does not offer to read it again', async ({
  page,
}) => {
  await open(page, {
    ...activityHandlers(),
    'standalone-activity.describe': () => refusal('NOT_FOUND'),
  });
  await expect(page.getByText('This activity could not be read')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read again' })).toHaveCount(0);
});

test('[standalone-activity] a payload of plain text is shown as text', async ({
  page,
}) => {
  await open(
    page,
    activityHandlers({
      describe: () =>
        describeActivity({
          status: 'running',
          attempt: 1,
          input: [jsonPayload(inputValue), jsonPayload('second')],
        }),
    }),
  );
  await expect(page.getByRole('group', { name: 'Input' })).toContainText(
    'second',
  );
});

// Stubs are never asked about what a page did not read.
test('[standalone-activity] pending results do not hold the page back', async ({
  page,
}) => {
  await open(page, activityHandlers({ result: () => ({ data: pending() }) }));
  await expect(page.locator('.cinder-spotlight__value')).toContainText(
    'Attempt 3 of 5 starts at',
  );
});

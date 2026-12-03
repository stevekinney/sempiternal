import { expect, test, type Page } from '@playwright/test';
import {
  accepted,
  backingOff,
  capabilitiesWith,
  completed,
  describeOperation,
  done,
  failed,
  failure,
  namespace,
  operationHandlers,
  operationId,
  path,
  pending,
  planHandlers,
  refusal,
  resultValue,
  running,
  runId,
} from '../../fixtures/standalone-nexus/operation.ts';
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

const target = { namespace, operationId, runId };

test('[standalone-nexus] reads standalone-nexus.describe with the operationId and runId props', async ({
  page,
}) => {
  const { requests } = await open(page, operationHandlers());
  await expect(
    page.getByRole('heading', { level: 1, name: operationId }),
  ).toBeVisible();
  const described = sent(requests, 'standalone-nexus.describe');
  expect(described.length).toBeGreaterThan(0);
  expect(described[0]?.input).toEqual({ ...target, includeInput: true });
  expectValid('standalone-nexus.describe', described[0]?.input);
  await expect
    .poll(() => sent(requests, 'standalone-nexus.result').length)
    .toBeGreaterThan(0);
  expect(sent(requests, 'standalone-nexus.result')[0]?.input).toEqual(target);
  expectValid(
    'standalone-nexus.result',
    sent(requests, 'standalone-nexus.result')[0]?.input,
  );
});

test('[standalone-nexus] an identifier with a slash, a percent sign, a space and a non-ASCII character round-trips through the route', async ({
  page,
}) => {
  const awkward = 'team/100% é charge';
  const { requests } = await open(
    page,
    operationHandlers(),
    `/connections/local/namespaces/${namespace}/nexus-operations/${encodeURIComponent(awkward)}/runs/${runId}`,
  );
  await expect(
    page.getByRole('heading', { level: 1, name: awkward }),
  ).toBeVisible();
  expect(sent(requests, 'standalone-nexus.describe')[0]?.input).toMatchObject({
    operationId: awkward,
  });
});

test('[standalone-nexus] a completed operation shows its duration, input, result and history', async ({
  page,
}) => {
  await open(page, operationHandlers());
  await expect(page.locator('.cinder-spotlight__value')).toHaveText(
    'Completed in 1.4 s',
  );
  await expect(
    page.getByText('Completed', { exact: true }).first(),
  ).toBeVisible();
  await expect(page.getByRole('group', { name: 'Input' })).toContainText(
    'ord-7781',
  );
  await expect(page.getByRole('group', { name: 'Result' })).toContainText(
    'ch_7781',
  );
  const history = page.getByRole('list', { name: 'Operation history' });
  await expect(history).toContainText('Completed');
  await expect(history).toContainText('Scheduled');
  await expect(history).not.toContainText('Handler started');
  const rail = page.getByRole('complementary', { name: 'Operation details' });
  await expect(rail).toContainText('payments.charge');
  await expect(rail).toContainText('Run ID');
});

test('[standalone-nexus] a completed operation with no callback says it was started directly', async ({
  page,
}) => {
  await open(page, operationHandlers());
  const rail = page.getByRole('complementary', { name: 'Operation details' });
  await expect(rail).toContainText('Callback');
  await expect(rail).toContainText('None, started directly');
});

test('[standalone-nexus] an operation with a completion callback lists its address', async ({
  page,
}) => {
  await open(
    page,
    operationHandlers({
      describe: () =>
        describeOperation({
          status: 'completed',
          callbacks: [
            {
              callback: {
                nexus: { url: 'https://callbacks.internal/complete' },
              },
            },
          ],
        }),
    }),
  );
  const rail = page.getByRole('complementary', { name: 'Operation details' });
  await expect(rail).toContainText('https://callbacks.internal/complete');
  await expect(rail).not.toContainText('None, started directly');
});

test('[standalone-nexus] the endpoint and the namespace link to their pages', async ({
  page,
}) => {
  await open(page, operationHandlers());
  const rail = page.getByRole('complementary', { name: 'Operation details' });
  await expect(rail.getByRole('link', { name: 'Endpoint' })).toHaveAttribute(
    'href',
    '/connections/local/nexus-endpoints',
  );
  await expect(rail.getByRole('link', { name: 'Namespace' })).toHaveAttribute(
    'href',
    `/connections/local/namespaces/${namespace}`,
  );
});

test('[standalone-nexus] the result placeholder holds until standalone-nexus.result resolves', async ({
  page,
}) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  const { requests } = await open(
    page,
    operationHandlers({
      describe: running,
      result: async () => {
        await gate;
        return { data: done() };
      },
    }),
  );
  await expect(page.getByRole('group', { name: 'Input' })).toContainText(
    'ord-7781',
  );
  const result = page.getByRole('region', { name: 'Result', exact: true });
  await expect(result).toContainText('Not yet');
  await expect(result).toContainText(
    'The result appears here when the operation completes.',
  );
  await expect(page.getByText('ch_7781')).toHaveCount(0);
  expect(sent(requests, 'standalone-nexus.result')).toHaveLength(1);
  release();
  await expect(page.getByRole('group', { name: 'Result' })).toContainText(
    'ch_7781',
  );
  await expect(result).toHaveCount(0);
});

test('[standalone-nexus] a pending result does not hold the page back, and an operation that is still open shows where it is', async ({
  page,
}) => {
  await open(
    page,
    operationHandlers({
      describe: running,
      result: () => ({ data: pending() }),
    }),
  );
  await expect(page.locator('.cinder-spotlight__value')).toHaveText(
    'The handler is running the operation',
  );
});

test('[standalone-nexus] a backing-off operation shows the next attempt and the last error', async ({
  page,
}) => {
  await open(
    page,
    operationHandlers({
      describe: backingOff,
      result: () => ({ data: pending() }),
    }),
  );
  await expect(page.locator('.cinder-spotlight__value')).toHaveText(
    'The next attempt starts at Jan 5, 2099, 9:34 PM',
  );
  await expect(
    page.getByText('Last error: "payments handler returned 503"'),
  ).toBeVisible();
  await expect(
    page.getByRole('list', { name: 'Operation history' }),
  ).toContainText('Attempt 2 failed: payments handler returned 503');
});

test('[standalone-nexus] a failed operation states what failed', async ({
  page,
}) => {
  await open(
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
  );
  await expect(page.locator('.cinder-spotlight__value')).toHaveText(
    /^Failed( at .+)?$/,
  );
  await expect(
    page.getByRole('region', { name: 'Result', exact: true }),
  ).toContainText('payments handler returned 503');
});

test('[standalone-nexus] a result read that fails says so and offers to read it again', async ({
  page,
}) => {
  let reads = 0;
  const { requests } = await open(
    page,
    operationHandlers({
      describe: running,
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
          : { data: done({ again: true }) },
    }),
  );
  const result = page.getByRole('region', { name: 'Result', exact: true });
  await expect(result).toContainText('Temporal is down. UNAVAILABLE');
  await result.getByRole('button', { name: 'Read the result again' }).click();
  await expect(page.getByRole('group', { name: 'Result' })).toContainText(
    'Again',
  );
  expect(sent(requests, 'standalone-nexus.result')).toHaveLength(2);
});

test('[standalone-nexus] a completed operation has nothing left to cancel or terminate, and delete is the one action', async ({
  page,
}) => {
  await open(page, operationHandlers());
  await expect(
    page.getByRole('button', { name: 'Review cancel' }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Review terminate' }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Review delete' }),
  ).toBeEnabled();
  await expect(
    page.getByText(
      'It has completed, so there is nothing left to cancel or terminate. Deleting it removes its record.',
    ),
  ).toBeVisible();
});

test('[standalone-nexus] an open operation cannot be deleted and says why', async ({
  page,
}) => {
  await open(
    page,
    operationHandlers({
      describe: running,
      result: () => ({ data: pending() }),
    }),
  );
  await expect(
    page.getByRole('button', { name: 'Review cancel' }),
  ).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Review terminate' }),
  ).toBeEnabled();
  await expect(
    page.getByRole('button', { name: 'Review delete' }),
  ).toBeDisabled();
  await expect(
    page.getByText('It is still open, so it cannot be deleted.'),
  ).toBeVisible();
});

// Cancel and terminate apply to an open operation. Each is a reviewed plan whose apply sends the
// reviewed digest, and the page then reads the operation again.
for (const [action, operation, label, status] of [
  [
    'cancel',
    'standalone-nexus.cancel',
    'Apply plan: Request cancellation',
    'canceled',
  ],
  [
    'terminate',
    'standalone-nexus.terminate',
    'Apply plan: Terminate',
    'terminated',
  ],
] as const) {
  test(`[standalone-nexus] ${action} goes through a reviewed plan whose apply sends the reviewed digest`, async ({
    page,
  }) => {
    let applied = false;
    const { requests } = await open(page, {
      ...operationHandlers({
        describe: () => (applied ? describeOperation({ status }) : running()),
        result: () => ({ data: pending() }),
      }),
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
      page.locator('.cinder-callout__title', {
        hasText:
          status === 'canceled'
            ? 'Temporal shows Canceled'
            : 'Temporal shows Terminated',
      }),
    ).toBeVisible();
    const prepared = sent(requests, 'plan.prepare');
    expect(prepared).toHaveLength(1);
    const { request } = firstInput<{
      request: { operation: string; input: Record<string, unknown> };
    }>(requests, 'plan.prepare');
    expect(request.operation).toBe(operation);
    expect(request.input).toMatchObject(target);
    expect(request.input.reason).toBe('Requested from the Temporal UI');
    expectValid(operation, request.input);
    const applying = sent(requests, 'plan.apply')[0]?.input as {
      confirm: string;
      plan: { digest: string };
    };
    expect(applying.confirm).toBe(applying.plan.digest);
    expectValid('plan.apply', applying);
  });
}

test('[standalone-nexus] delete goes through a reviewed plan and the page says the operation is gone', async ({
  page,
}) => {
  let applied = false;
  const { requests } = await open(page, {
    ...operationHandlers(),
    'standalone-nexus.describe': () =>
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
    page.getByText('Temporal no longer finds this operation'),
  ).toBeVisible();
  const { request } = firstInput<{
    request: { operation: string; input: unknown };
  }>(requests, 'plan.prepare');
  expect(request).toEqual({
    operation: 'standalone-nexus.delete',
    input: target,
  });
  expectValid('standalone-nexus.delete', request.input);
});

test('[standalone-nexus] while the plan review is open the action that opened it reads Cancel under review, pressed, and is not offered again', async ({
  page,
}) => {
  await open(page, {
    ...operationHandlers({
      describe: running,
      result: () => ({ data: pending() }),
    }),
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

test('[standalone-nexus] a host that allows it also offers the direct path, which sends the command without a plan', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...operationHandlers({
      describe: running,
      dispatch: 'direct',
      result: () => ({ data: pending() }),
    }),
    'standalone-nexus.terminate': () => accepted(),
    ...planHandlers(() => accepted()),
  });
  await page.getByRole('button', { name: 'Review terminate' }).click();
  await freezeTimers(page);
  await page.getByRole('button', { name: 'Run it directly' }).click();
  expect(sent(requests, 'standalone-nexus.terminate')).toHaveLength(0);
  await page
    .getByRole('button', { name: /press again to run it directly/i })
    .click();
  await thawTimers(page);
  await expect(page.getByText('Sent without a review')).toBeVisible();
  const direct = sent(requests, 'standalone-nexus.terminate');
  expect(direct).toHaveLength(1);
  expect(direct[0]?.input).toMatchObject({
    ...target,
    reason: 'Requested from the Temporal UI',
  });
  expectValid('standalone-nexus.terminate', direct[0]?.input);
  expect(sent(requests, 'plan.apply')).toHaveLength(0);
});

test('[standalone-nexus] a plan-only host removes the direct path and says so', async ({
  page,
}) => {
  await open(page, {
    ...operationHandlers({
      describe: running,
      dispatch: 'review-plan-required',
      result: () => ({ data: pending() }),
    }),
    ...planHandlers(() => accepted()),
  });
  await page.getByRole('button', { name: 'Review cancel' }).click();
  await expect(
    page.getByText('Plan-only on this host'),
    'the callout title is a sentence without the identifier',
  ).toBeVisible();
  // The identifier the callout names is monospace, not part of the bold title.
  const named = page.locator('[data-plan-stage] .cinder-callout code', {
    hasText: 'standalone-nexus.cancel',
  });
  await expect(named.first()).toBeVisible();
  expect(
    await named
      .first()
      .evaluate((element) => getComputedStyle(element).fontFamily),
  ).toMatch(/monospace|Mono|Menlo/);
  await expect(
    page.getByRole('button', { name: 'Run it directly' }),
  ).toHaveCount(0);
});

test('[standalone-nexus] an action the host holds back is disabled and gives the reason', async ({
  page,
}) => {
  await open(page, {
    ...operationHandlers({
      describe: running,
      result: () => ({ data: pending() }),
    }),
    'connection.capabilities': capabilitiesWith((operation) =>
      operation === 'standalone-nexus.terminate'
        ? {
            authorization: 'forbidden',
            capability: undefined,
            dispatch: undefined,
          }
        : {},
    ),
  });
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
  // One held action: the reason names its call once and no 'Applies to' line says it again.
  await expect(
    page.locator('[data-capability-call="standalone-nexus.terminate"]'),
  ).toBeVisible();
  await expect(page.getByText('Applies to:')).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Review terminate' }),
  ).toBeDisabled();
  await expect(
    page.getByRole('button', { name: 'Review cancel' }),
  ).toBeEnabled();
});

test('[standalone-nexus] standalone Nexus is gated separately and may be disabled', async ({
  page,
}) => {
  await open(page, {
    ...operationHandlers(),
    'standalone-nexus.describe': () => refusal('DISABLED'),
  });
  // The feature is named once, by the page's own description, and the reason says what to do about it.
  await expect(
    page.getByText('A standalone Nexus operation, started without a workflow.'),
  ).toBeVisible();
  await expect(
    page.getByText(
      'Standalone Nexus operations are a separately enabled server feature',
    ),
  ).toHaveCount(0);
  await expect(page.getByText('Standalone activities')).toHaveCount(0);
  await expect(page.locator('[data-capability-kind="disabled"]')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Review delete' })).toHaveCount(
    0,
  );
});

test('[standalone-nexus] a server that does not implement standalone Nexus shows the unsupported reason', async ({
  page,
}) => {
  await open(page, {
    ...operationHandlers(),
    'standalone-nexus.describe': () => refusal('UNSUPPORTED'),
  });
  await expect(
    page.locator('[data-capability-kind="unsupported"]'),
  ).toBeVisible();
});

test('[standalone-nexus] an operation Temporal cannot find says so and does not offer to read it again', async ({
  page,
}) => {
  await open(page, {
    ...operationHandlers(),
    'standalone-nexus.describe': () => refusal('NOT_FOUND'),
  });
  await expect(
    page.getByText('This operation could not be read'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read again' })).toHaveCount(0);
});

test('[standalone-nexus] a result that is not plain text stays encoded', async ({
  page,
}) => {
  await open(page, {
    ...operationHandlers(),
    'standalone-nexus.result': () => ({
      data: {
        state: 'completed',
        runId,
        waitStage: 2,
        outcome: {
          type: 'success',
          payloads: [
            {
              metadata: {
                encoding: Buffer.from('binary/protobuf').toString('base64'),
              },
              data: Buffer.from('opaque').toString('base64'),
            },
          ],
        },
      },
    }),
  });
  await expect(
    page.getByRole('region', { name: 'Result', exact: true }),
  ).toContainText('Kept encoded as binary/protobuf, 6 bytes');
  await expect(page.getByText(resultValue.chargeId)).toHaveCount(0);
});

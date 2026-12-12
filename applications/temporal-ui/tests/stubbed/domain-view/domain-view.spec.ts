import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  approvals,
  capabilities,
  contractNames,
  decideElsewhere,
  decisionMessages,
  digestOf,
  domainHandlers,
  failure,
  itemsFrame,
  now,
  refunds,
  refusal,
  reviewer,
  revise,
  unregistered,
  world,
  type StubType,
} from '../../fixtures/domain-view/domain-view.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubAnswer,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';

const approvalType = approvals().name;
const refundType = refunds().name;
const base = '/connections/local/namespaces/default';
const domain = (type: string) =>
  `${base}/workflow-types/${encodeURIComponent(type)}`;
const shell = namespaceListHandler(['default', 'payments']);

async function open(page: Page, handlers: StubHandlers, path: string) {
  await page.clock.setFixedTime(new Date(now));
  const stub = await installGatewayStub(page, { ...shell, ...handlers });
  await visit(page, path);
  return stub;
}
const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);
/** The page decides only through the host's approval operations, never by sending messages itself. */
const sentNoMessages = (requests: Envelope[]) => {
  for (const id of ['workflow.query', 'workflow.update', 'workflow.signal'])
    expect(operations(requests, id)).toHaveLength(0);
};
const loaded = (page: Page) => page.locator('[data-domain-view]');
const head = (page: Page) => page.locator('[data-head]');
const result = (page: Page) => page.locator('[data-decision-result]');
const execution = (id: string, runId: string) => ({
  kind: 'workflow-execution',
  connectionId: 'local',
  namespace: 'default',
  workflowId: id,
  runId,
});
const runOf = (types: StubType[], type: string, id: string) =>
  types
    .find((candidate) => candidate.name === type)!
    .runs.find((run) => run.id === id)!;
const openQuery = (type: string) =>
  `WorkflowType = '${type}' AND ExecutionStatus = 'Running'`;
const closedQuery = (type: string) =>
  `WorkflowType = '${type}' AND ExecutionStatus != 'Running'`;
const approve = (page: Page) => page.getByRole('button', { name: 'Approve' });
const reject = (page: Page) => page.getByRole('button', { name: 'Reject' });
const uuid = /^[0-9a-f-]{36}$/;

// ---------------------------------------------------------------------------------------------
// The type, the lists and the head of the queue

test('[domain-view] reads its workflowType from its prop: two types render their own title, searches and items', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    approvalType,
  );
  await expect(head(page)).toHaveAttribute('data-head', 'approval-061');
  await expect(page.locator('main')).not.toContainText('Refund order 9');
  const searches = operations(requests, 'workflow.search').map(
    (request) => request.input,
  );
  expect(searches).toContainEqual({
    criteria: { namespace: 'default', query: openQuery(approvalType) },
    pageSize: 25,
  });
  expect(searches).toContainEqual({
    criteria: { namespace: 'default', query: closedQuery(approvalType) },
    pageSize: 25,
  });
  // The same page at another type's address reads that type and none of the first.
  await visit(page, domain(refundType));
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    refundType,
  );
  await expect(head(page)).toHaveAttribute('data-head', 'refund-9');
  await expect(page.locator('main')).not.toContainText('approval-061');
  const later = operations(requests, 'workflow.search').map(
    (request) => request.input,
  );
  expect(later).toContainEqual({
    criteria: { namespace: 'default', query: openQuery(refundType) },
    pageSize: 25,
  });
});

test('[domain-view] the head of the queue shows the request that has waited longest: its action, revision, requester, expiry and history', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  const card = head(page);
  await expect(card).toHaveAttribute('data-head', 'approval-061');
  // An item is named by its action's summary, and it has waited since its run began.
  await expect(card).toContainText('Deploy api:42 to production');
  await expect(card).toContainText('Waiting 42 min');
  for (const text of [
    'deployment.apply',
    'service/api',
    'Revision',
    'Requested by',
    'requester',
    'Nov 21, 00:00 UTC',
  ])
    await expect(card).toContainText(text);
  await expect(card.locator('[data-audit]')).toContainText(
    'Requested by requester, Nov 20, 21:03 UTC',
  );
  await expect(card.getByRole('link', { name: 'Run' })).toHaveAttribute(
    'href',
    `${base}/workflows/approval-061/runs/${runOf(types, approvalType, 'approval-061').runId}`,
  );
  await expect(approve(page)).toBeEnabled();
  await expect(reject(page)).toBeEnabled();
  // The rest wait under it, oldest first; one without a summary is named by its operation and target.
  const rest = page.locator('.next');
  await expect(rest.getByRole('listitem').first()).toContainText(
    'Scale workers to 12',
  );
  await expect(rest).toContainText('namespace.update on namespace/payments');
  await expect(
    page.getByRole('radio', { name: 'Waiting on you (3)' }),
  ).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Decided (2)' })).toBeVisible();
  // Every run is read with `approval.inspect`, naming the run exactly.
  const inspections = operations(requests, 'approval.inspect').map(
    (request) => request.input,
  );
  expect(inspections).toContainEqual({
    execution: execution(
      'approval-061',
      runOf(types, approvalType, 'approval-061').runId,
    ),
  });
  expect(inspections).toHaveLength(5);
  sentNoMessages(requests);
});

test('[domain-view] the decided list says how each request settled, who decided it as the receipt records, and why', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  await open(page, handlers, domain(approvalType));
  await page.getByRole('radio', { name: 'Decided (2)' }).click();
  const list = page.locator('[data-decided-list]');
  await expect(list).toContainText('Deploy api:41 to production');
  await expect(list).toContainText('Rejected');
  await expect(list).toContainText('Nov 20, 20:58 UTC, by dana');
  await expect(list).toContainText('The image failed its scan');
  await expect(list).toContainText('Rotate the signing key');
  await expect(list).toContainText('Approved');
  await expect(list).toContainText('by sam');
});

test('[domain-view] a closed run whose state is gone is read from the receipt History recorded', async ({
  page,
}) => {
  const types = world();
  runOf(types, approvalType, 'approval-058').stateUnavailable = true;
  const { handlers } = domainHandlers(types);
  await open(page, handlers, domain(approvalType));
  await page.getByRole('radio', { name: 'Decided (2)' }).click();
  const list = page.locator('[data-decided-list]');
  await expect(list).toContainText('approval-058');
  await expect(list).toContainText('Rejected');
  await expect(list).toContainText('by dana');
});

test('[domain-view] a request that expired or was withdrawn leaves the queue while its run is open', async ({
  page,
}) => {
  const types = world();
  runOf(types, approvalType, 'approval-061').status = 'expired';
  Object.assign(runOf(types, approvalType, 'approval-062'), {
    status: 'canceled',
    cancellationReason: 'Superseded by api:43',
  });
  const { handlers } = domainHandlers(types);
  await open(page, handlers, domain(approvalType));
  await expect(head(page)).toHaveAttribute('data-head', 'approval-063');
  await page.getByRole('radio', { name: 'Decided (4)' }).click();
  const list = page.locator('[data-decided-list]');
  await expect(list).toContainText('Expired');
  await expect(list).toContainText('Canceled');
  await expect(list).toContainText('Superseded by api:43');
});

test('[domain-view] a run that cannot be read is listed and says so, and is never the head', async ({
  page,
}) => {
  const types = world();
  runOf(types, approvalType, 'approval-061').inspectFails = true;
  runOf(types, approvalType, 'approval-062').stateUnavailable = true;
  const { handlers } = domainHandlers(types);
  await open(page, handlers, domain(approvalType));
  await expect(head(page)).toHaveAttribute('data-head', 'approval-063');
  await expect(page.locator('.next')).toContainText('Not readable');
  await expect(page.locator('.next')).toContainText('approval-061');
  await expect(page.locator('.next')).toContainText('approval-062');
});

test('[domain-view] when no waiting run can be read, the head says so and cannot be decided', async ({
  page,
}) => {
  const types = [{ ...approvals(), runs: approvals().runs.slice(0, 1) }];
  types[0]!.runs[0]!.stateUnavailable = true;
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  await expect(head(page)).toHaveAttribute('data-head', 'approval-061');
  await expect(page.locator('[data-not-readable]')).toBeVisible();
  await expect(approve(page)).toBeDisabled();
  await expect(reject(page)).toBeDisabled();
  expect(operations(requests, 'approval.decide')).toHaveLength(0);
});

test('[domain-view] nothing waiting and nothing decided say so with a link to the type in Executions', async ({
  page,
}) => {
  const types = [{ ...approvals(), runs: [] }];
  const { handlers } = domainHandlers(types);
  await open(page, handlers, domain(approvalType));
  const nothing = page.locator('[data-nothing-waiting]');
  await expect(nothing).toContainText('Nothing is waiting on you');
  await expect(nothing.getByRole('link')).toHaveAttribute(
    'href',
    `${base}/executions?query=${encodeURIComponent(`WorkflowType = '${approvalType}'`)}`,
  );
  await page.getByRole('radio', { name: 'Decided (0)' }).click();
  await expect(page.locator('[data-nothing-decided]')).toContainText(
    'Nothing has been decided yet',
  );
});

// ---------------------------------------------------------------------------------------------
// The decision

test('[domain-view] Approve sends approval.decide bound to the revision and action digest the run reported, and the receipt names the reviewer', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  const run = runOf(types, approvalType, 'approval-061');
  await approve(page).click();
  await expect(result(page)).toContainText(
    `Approved approval-061. The approve decision was recorded as ${reviewer}.`,
  );
  const sent = operations(requests, 'approval.decide');
  expect(sent).toHaveLength(1);
  expect(sent[0]?.input).toEqual({
    execution: execution('approval-061', run.runId),
    approvalId: 'approval-061',
    revision: 1,
    actionDigest: digestOf(run),
    outcome: 'approved',
    commandId: expect.stringMatching(uuid),
  });
  sentNoMessages(requests);
  // The lists are read again: the next run is the head, and the decided one names its reviewer.
  await expect(head(page)).toHaveAttribute('data-head', 'approval-062');
  await page.getByRole('radio', { name: 'Decided (3)' }).click();
  const list = page.locator('[data-decided-list]');
  await expect(list).toContainText('Deploy api:42 to production');
  await expect(list).toContainText(`by ${reviewer}`);
});

test('[domain-view] Reject sends approval.decide with the rejected outcome', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  const { requests } = await open(page, handlers, domain(approvalType));
  await reject(page).click();
  await expect(result(page)).toContainText(
    `Rejected approval-061. The reject decision was recorded as ${reviewer}.`,
  );
  expect(operations(requests, 'approval.decide')[0]?.input).toMatchObject({
    approvalId: 'approval-061',
    outcome: 'rejected',
  });
});

test('[domain-view] a decision carries the revision its run reports, not a fixed one', async ({
  page,
}) => {
  const types = world();
  revise(runOf(types, refundType, 'refund-9'));
  revise(runOf(types, refundType, 'refund-9'));
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(refundType));
  await expect(head(page)).toContainText('3');
  await approve(page).click();
  await expect(result(page)).toContainText('Approved refund-9.');
  expect(operations(requests, 'approval.decide')[0]?.input).toMatchObject({
    approvalId: 'refund-9',
    revision: 3,
  });
});

test('[domain-view] a request someone else decided first is refused as DecisionConflict and says so', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  await expect(approve(page)).toBeEnabled();
  // Someone else decides while this page is open, and the run stays open.
  decideElsewhere(
    runOf(types, approvalType, 'approval-061'),
    'approved',
    'dana',
    false,
  );
  await approve(page).click();
  await expect(result(page)).toContainText(
    'approval-061 was decided by someone else a moment ago, so your approve decision was not recorded.',
  );
  await expect(result(page).locator('.error-code')).toHaveText(
    'DecisionConflict',
  );
  expect(operations(requests, 'approval.decide')).toHaveLength(1);
  // The page reads again, and the run is no longer the head.
  await expect(head(page)).toHaveAttribute('data-head', 'approval-062');
});

test('[domain-view] a request revised after it was shown is refused as StaleRevision, and the page offers the new revision', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  await expect(head(page)).toContainText('Revision');
  revise(runOf(types, approvalType, 'approval-061'));
  await approve(page).click();
  await expect(result(page)).toContainText(
    'approval-061 changed after it was shown, so your approve decision was not recorded. Review it again.',
  );
  await expect(result(page).locator('.error-code')).toHaveText('StaleRevision');
  // The page reads again and now holds the new revision; deciding it again is a new command.
  await expect(head(page).getByText('2', { exact: true })).toBeVisible();
  await approve(page).click();
  await expect(result(page)).toContainText('Approved approval-061.');
  const [first, second] = operations(requests, 'approval.decide').map(
    (request) => request.input as { revision: number; commandId: string },
  );
  expect(first?.revision).toBe(1);
  expect(second?.revision).toBe(2);
  expect(second?.commandId).not.toBe(first?.commandId);
});

for (const [failureType, text] of [
  [
    'ExpiredDecision',
    'approval-061 expired before your approve decision arrived, so it was not recorded.',
  ],
  [
    'ApprovalCanceled',
    'approval-061 was withdrawn, so your approve decision was not recorded.',
  ],
  [
    'ApprovalClosed',
    'approval-061 has closed, so your approve decision was not recorded.',
  ],
  [
    'InvalidDecision',
    'The workflow refused the approve decision for approval-061, so it was not recorded.',
  ],
] as const)
  test(`[domain-view] a decision refused as ${failureType} says why, with the failure type after`, async ({
    page,
  }) => {
    const { handlers } = domainHandlers(world());
    await open(
      page,
      { ...handlers, 'approval.decide': () => refusal(failureType) },
      domain(approvalType),
    );
    await approve(page).click();
    await expect(result(page)).toContainText(text);
    await expect(result(page)).not.toContainText('decided by someone else');
    await expect(result(page).locator('.error-code')).toHaveText(failureType);
  });

test('[domain-view] a decision the host refuses for the reviewer says so and was not sent', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  for (const [answer, text, code] of [
    [
      failure('FORBIDDEN', 'You may not decide this approval.'),
      'You may not decide approval-061, so the approve decision was not sent.',
      'FORBIDDEN',
    ],
    [
      {
        error: {
          code: 'UNAUTHENTICATED',
          message: 'Sign in to decide.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      } as StubAnswer,
      'The approve decision for approval-061 needs a signed-in reviewer, so it was not sent.',
      'UNAUTHENTICATED',
    ],
  ] as const) {
    await open(
      page,
      { ...handlers, 'approval.decide': () => answer },
      domain(approvalType),
    );
    await approve(page).click();
    await expect(result(page)).toContainText(text);
    await expect(result(page).locator('.error-code')).toHaveText(code);
  }
});

test('[domain-view] a decision whose outcome is unknown says so, and reading the run again shows it was recorded', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  let answers = 0;
  const { requests } = await open(
    page,
    {
      ...handlers,
      // The send is recorded, but its answer is lost on the way back.
      'approval.decide': async (input) => {
        answers += 1;
        const answer = await handlers['approval.decide']!(input);
        return answers === 1
          ? {
              error: {
                code: 'UNKNOWN_OUTCOME',
                message: 'The connection dropped.',
                retry: 'do-not-retry',
                outcome: 'unknown',
              },
            }
          : answer;
      },
    },
    domain(approvalType),
  );
  await approve(page).click();
  await expect(result(page)).toContainText(
    'It is not known whether the approve decision for approval-061 was recorded. Sending it again is safe',
  );
  await expect(result(page).locator('.error-code')).toHaveText(
    'UNKNOWN_OUTCOME',
  );
  // The page reads again: the run's receipt is there, so it has left the queue, and nothing
  // else is sent for it.
  await expect(head(page)).toHaveAttribute('data-head', 'approval-062');
  expect(operations(requests, 'approval.decide')).toHaveLength(1);
});

test('[domain-view] a decision whose outcome is unknown is sent again under the same command ID, and the Workflow records it once', async ({
  page,
}) => {
  const types = world();
  const { handlers, commands } = domainHandlers(types);
  let answers = 0;
  const { requests } = await open(
    page,
    {
      ...handlers,
      // The first send never reached the Workflow, so the run reads as open again.
      'approval.decide': (input) => {
        answers += 1;
        return answers === 1
          ? {
              error: {
                code: 'UNKNOWN_OUTCOME',
                message: 'The connection dropped.',
                retry: 'do-not-retry',
                outcome: 'unknown',
              },
            }
          : handlers['approval.decide']!(input);
      },
    },
    domain(approvalType),
  );
  await approve(page).click();
  await expect(result(page).locator('.error-code')).toHaveText(
    'UNKNOWN_OUTCOME',
  );
  await expect(head(page)).toHaveAttribute('data-head', 'approval-061');
  await expect(approve(page)).toBeEnabled();
  await approve(page).click();
  await expect(result(page)).toContainText(
    `Approved approval-061. The approve decision was recorded as ${reviewer}.`,
  );
  const [first, second] = operations(requests, 'approval.decide').map(
    (request) => (request.input as { commandId: string }).commandId,
  );
  expect(second).toBe(first);
  expect(commands.size).toBe(1);
});

test('[domain-view] a settled request shows what History holds for it', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  await open(page, handlers, domain(approvalType));
  await page.getByRole('radio', { name: 'Decided (2)' }).click();
  const trail = page
    .locator('[data-decided-list] [data-audit]')
    .filter({ hasText: 'dana' });
  await expect(trail).toContainText('Requested by requester');
  await expect(trail).toContainText('Rejected by dana, accepted');
  await expect(trail).toContainText(
    'Rejected by dana, recorded, Nov 20, 20:58 UTC',
  );
  await expect(trail).toContainText('Run completed');
});

test('[domain-view] a history that could not be read to its end says entries may be missing', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  await open(
    page,
    {
      ...handlers,
      'approval.inspect': async (input) => {
        const answer = (await handlers['approval.inspect']!(input)) as {
          data: { historyComplete: boolean };
        };
        return { data: { ...answer.data, historyComplete: false } };
      },
    },
    domain(approvalType),
  );
  await expect(page.locator('[data-history-incomplete]')).toContainText(
    'History could not be read to its end',
  );
  await page.getByRole('radio', { name: 'Decided (2)' }).click();
  await expect(page.locator('[data-decided-list]').first()).toContainText(
    'History not read to its end',
  );
});

test('[domain-view] a decision that fails before it is sent may be tried again under the same command ID', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  let answers = 0;
  const { requests } = await open(
    page,
    {
      ...handlers,
      'approval.decide': (input) => {
        answers += 1;
        return answers === 1
          ? failure('UNAVAILABLE', 'Temporal is down.')
          : handlers['approval.decide']!(input);
      },
    },
    domain(approvalType),
  );
  await approve(page).click();
  await expect(result(page)).toContainText(
    'The approve decision for approval-061 was not sent. Try again.',
  );
  await expect(result(page).locator('.error-code')).toHaveText('UNAVAILABLE');
  await expect(approve(page)).toBeEnabled();
  await approve(page).click();
  await expect(result(page)).toContainText('Approved approval-061.');
  const [first, second] = operations(requests, 'approval.decide').map(
    (request) => (request.input as { commandId: string }).commandId,
  );
  expect(second).toBe(first);
});

test('[domain-view] a decision held back by a capability result renders its reason and sends nothing', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  const { requests } = await open(
    page,
    {
      ...handlers,
      'connection.capabilities': capabilities({
        'approval.decide': 'forbidden',
      }),
    },
    domain(approvalType),
  );
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
  await expect(approve(page)).toBeDisabled();
  await expect(reject(page)).toBeDisabled();
  expect(operations(requests, 'approval.decide')).toHaveLength(0);
  // The capability check asks about a decision the operation would accept.
  const [check] = operations(requests, 'connection.capabilities').map(
    (request) =>
      (request.input as { checks: { operation: string; input: unknown }[] })
        .checks[0],
  );
  expect(check).toMatchObject({
    operation: 'approval.decide',
    input: { approvalId: 'approval-061', revision: 1, outcome: 'approved' },
  });
});

test('[domain-view] on a plan-required host a decision is held, since the decision has no plan, and nothing is sent', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  const { requests } = await open(
    page,
    {
      ...handlers,
      'connection.capabilities': capabilities({}, 'plan-required'),
    },
    domain(approvalType),
  );
  await expect(
    page.locator('[data-capability-kind="plan-required"]'),
  ).toBeVisible();
  await expect(approve(page)).toBeDisabled();
  await expect(reject(page)).toBeDisabled();
  expect(operations(requests, 'approval.decide')).toHaveLength(0);
  expect(operations(requests, 'plan.prepare')).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------
// Live updates

test('[domain-view] the lists update from workflow-stream.poll without a reload', async ({
  page,
}) => {
  const types = world();
  const { handlers, control } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  await expect(head(page)).toHaveAttribute('data-head', 'approval-061');
  // The page follows the head run's stream: one poll is held open for it.
  await expect
    .poll(() => operations(requests, 'workflow-stream.poll').length)
    .toBe(1);
  expect(operations(requests, 'workflow-stream.poll')[0]?.input).toEqual({
    execution: execution(
      'approval-061',
      runOf(types, approvalType, 'approval-061').runId,
    ),
    topics: [],
    offset: 0,
    pollId: expect.stringMatching(/^[0-9a-f-]{36}$/),
  });
  const reads = operations(requests, 'workflow.search').length;
  // The page is marked, so a reload would show: the mark does not survive one.
  await page.evaluate(() => {
    (window as unknown as { __kept: boolean }).__kept = true;
  });
  // Another person decides the head, and the stream says something changed.
  decideElsewhere(types[0]!.runs[0]!, 'approved');
  control.send(itemsFrame(0));
  await expect(head(page)).toHaveAttribute('data-head', 'approval-062');
  await expect(
    page.getByRole('radio', { name: 'Waiting on you (2)' }),
  ).toBeChecked();
  expect(operations(requests, 'workflow.search').length).toBeGreaterThan(reads);
  // The first run's stream resumed after the frame it was given, and the page now follows the new
  // head's from the start.
  const polls = () =>
    operations(requests, 'workflow-stream.poll').map(
      (request) =>
        request.input as {
          execution: { workflowId: string };
          offset: number;
        },
    );
  await expect
    .poll(() =>
      polls().some(
        (poll) =>
          poll.execution.workflowId === 'approval-061' && poll.offset === 1,
      ),
    )
    .toBe(true);
  await expect
    .poll(() =>
      polls().some(
        (poll) =>
          poll.execution.workflowId === 'approval-062' && poll.offset === 0,
      ),
    )
    .toBe(true);
  expect(
    await page.evaluate(
      () => (window as unknown as { __kept?: boolean }).__kept,
    ),
  ).toBe(true);
});

test('[domain-view] a stream that cannot be followed says so, and the page keeps reading by itself', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  await open(
    page,
    {
      ...handlers,
      'workflow-stream.poll': () =>
        failure('UNSUPPORTED', 'No Workflow Stream is registered.'),
    },
    domain(approvalType),
  );
  await expect(page.locator('[data-live-unavailable]')).toContainText(
    'cannot follow the run live',
  );
  await expect(head(page)).toBeVisible();
});

// ---------------------------------------------------------------------------------------------
// No contract, and the reads that fail

test('[domain-view] a workflow type with no registered contract has no domain view and links to its runs in Executions', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  const { requests } = await open(page, handlers, domain(unregistered().name));
  const state = page.locator('[data-no-registered-contract]');
  await expect(state).toContainText('No domain view for this workflow type');
  await expect(state).toContainText('message contract is not registered');
  await expect(state.getByRole('link')).toHaveAttribute(
    'href',
    `${base}/executions?query=${encodeURIComponent(`WorkflowType = '${unregistered().name}'`)}`,
  );
  await expect(approve(page)).toHaveCount(0);
  expect(operations(requests, 'workflow.search')).toHaveLength(0);
  expect(operations(requests, 'approval.inspect')).toHaveLength(0);
});

test('[domain-view] a type that registers only the state Query, a type with the version-1 sample names, and a host with no manifest, have no domain view either', async ({
  page,
}) => {
  const incomplete = [{ ...approvals(), complete: false }];
  const { handlers } = domainHandlers(incomplete);
  const { requests } = await open(page, handlers, domain(approvalType));
  await expect(page.locator('[data-no-registered-contract]')).toBeVisible();
  expect(operations(requests, 'workflow.search')).toHaveLength(0);
  // The version-1 sample's `decision` Query and `decide` Update are not the approval protocol.
  const named = domainHandlers(world());
  await open(
    page,
    {
      ...named.handlers,
      'application.describe': () => ({
        data: {
          version: 1 as const,
          revision: 'r1',
          source: 'orders.manifest.ts',
          provenance: 'project-declared' as const,
          workflows: [
            {
              namespace: 'default',
              taskQueues: ['orders'],
              workflowType: approvalType,
              protocolVersion: '1',
              startSchema: { type: 'object' },
              messages: [
                { ...decisionMessages[0]!, name: 'decision' },
                { ...decisionMessages[1]!, name: 'decide' },
              ],
            },
          ],
        },
      }),
    },
    domain(approvalType),
  );
  await expect(page.locator('[data-no-registered-contract]')).toBeVisible();
  // The reserved decide name on a Signal is not the contract either.
  await open(
    page,
    {
      ...named.handlers,
      'application.describe': () => ({
        data: {
          version: 1 as const,
          revision: 'r1',
          source: 'orders.manifest.ts',
          provenance: 'project-declared' as const,
          workflows: [
            {
              namespace: 'default',
              taskQueues: ['orders'],
              workflowType: approvalType,
              protocolVersion: '1',
              startSchema: { type: 'object' },
              messages: [
                decisionMessages[0]!,
                {
                  kind: 'signal' as const,
                  name: contractNames.decide,
                  inputSchema: {},
                },
              ],
            },
          ],
        },
      }),
    },
    domain(approvalType),
  );
  await expect(page.locator('[data-no-registered-contract]')).toBeVisible();
  const absent = domainHandlers(world());
  await open(
    page,
    {
      ...absent.handlers,
      'application.describe': () =>
        failure('UNSUPPORTED', 'This host has no manifest.'),
    },
    domain(approvalType),
  );
  await expect(page.locator('[data-no-registered-contract]')).toBeVisible();
});

test('[domain-view] a manifest or a search that is refused renders the reason', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  await open(
    page,
    {
      ...handlers,
      'application.describe': () =>
        failure('FORBIDDEN', 'You may not read the manifest.'),
    },
    domain(approvalType),
  );
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
  await open(
    page,
    {
      ...handlers,
      'workflow.search': () => failure('UNAVAILABLE', 'Visibility is down.'),
    },
    domain(approvalType),
  );
  await expect(page.locator('[data-read-failure="UNAVAILABLE"]')).toContainText(
    'Visibility is down.',
  );
});

test('[domain-view] the title is the workflowType in the address, in monospace', async ({
  page,
}) => {
  const { handlers } = domainHandlers([approvals(), refunds(), unregistered()]);
  await open(page, handlers, domain(approvalType));
  const title = page.getByRole('heading', { level: 1 });
  await expect(title.locator('code')).toHaveText(approvalType);
  await expect(
    page.getByText('Workflow type', { exact: false }).first(),
  ).toBeVisible();
  const face = (locator: Locator) =>
    locator.evaluate((element) => getComputedStyle(element).fontFamily);
  expect(await face(title.locator('code'))).toMatch(/mono/i);
});

test('[domain-view] has no layout problems', async ({ page }) => {
  const { handlers } = domainHandlers(world());
  await open(page, handlers, domain(approvalType));
  await expect(loaded(page)).toBeVisible();
  await assertNoOverlap(page);
  await page.getByRole('radio', { name: 'Decided (2)' }).click();
  await expect(page.locator('[data-decided-list]')).toBeVisible();
  await assertNoOverlap(page);
});

// ---------------------------------------------------------------------------------------------
// Edges

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`[domain-view] the facts and the listed items start on the heading's edge at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { handlers } = domainHandlers(world());
    await open(page, handlers, domain(approvalType));
    await expect(head(page)).toBeVisible();
    const measure = () =>
      page.evaluate(() => {
        const textEdge = (element: Element) => {
          // A cell whose label is generated content (Cinder's stacked label, or an identifier title's kind
          // set beside it in the card's label column) starts with the label, at the cell's content edge;
          // a range over the cell's nodes cannot see generated content.
          const label = getComputedStyle(element, '::before');
          if (
            label.display !== 'none' &&
            label.content !== 'none' &&
            label.content !== 'normal'
          )
            return (
              element.getBoundingClientRect().left +
              parseFloat(getComputedStyle(element).paddingInlineStart)
            );
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getBoundingClientRect().left;
        };
        const column =
          document.querySelector('h1')?.getBoundingClientRect().left ?? NaN;
        return {
          column,
          facts: [...document.querySelectorAll('[data-head] dt')].map(textEdge),
          items: [...document.querySelectorAll('.next strong')].map(textEdge),
        };
      });
    const waiting = await measure();
    expect(waiting.facts.length).toBeGreaterThan(0);
    expect(waiting.items.length).toBe(2);
    for (const left of [...waiting.facts, ...waiting.items])
      expect(Math.abs(left - waiting.column)).toBeLessThanOrEqual(1);
    await page.getByRole('radio', { name: 'Decided (2)' }).click();
    await expect(page.locator('[data-decided-list]')).toBeVisible();
    const decided = await measure();
    expect(decided.items.length).toBe(2);
    for (const left of decided.items)
      expect(Math.abs(left - decided.column)).toBeLessThanOrEqual(1);
  });
}

import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  approvals,
  capabilities,
  contractNames,
  decisionMessages,
  domainHandlers,
  failure,
  itemsFrame,
  now,
  refunds,
  release,
  unregistered,
  world,
  type StubType,
} from '../../fixtures/domain-view/domain-view.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';

const approvalType = 'approvalWorkflow';
const refundType = 'refundWorkflow';
const base = '/connections/local/namespaces/default';
const domain = (type: string) =>
  `${base}/workflow-types/${encodeURIComponent(type)}`;
const shell = namespaceListHandler(['default', 'payments']);
const noArguments = { encoding: 'application', values: [] };

async function open(page: Page, handlers: StubHandlers, path: string) {
  await page.clock.setFixedTime(new Date(now));
  const stub = await installGatewayStub(page, { ...shell, ...handlers });
  await visit(page, path);
  return stub;
}
const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);
const loaded = (page: Page) => page.locator('[data-domain-view]');
const head = (page: Page) => page.locator('[data-head]');
/** The one argument a decision carries: the version the query last reported and the decision. */
const decision = (version: number, outcome: 'approved' | 'rejected') => ({
  encoding: 'application',
  values: [{ version, decision: outcome }],
});
const execution = (id: string, runId: string) => ({
  kind: 'workflow-execution',
  connectionId: 'local',
  namespace: 'default',
  workflowId: id,
  runId,
});
const runIdOf = (types: StubType[], type: string, id: string) =>
  types
    .find((candidate) => candidate.name === type)!
    .runs.find((run) => run.id === id)!.runId;
const openQuery = (type: string) =>
  `WorkflowType = '${type}' AND ExecutionStatus = 'Running'`;
const closedQuery = (type: string) =>
  `WorkflowType = '${type}' AND ExecutionStatus != 'Running'`;
/** An update the workflow's validator refused: it completes with the workflow's own failure. */
const refusedUpdate = (
  run: { workflowId: string; runId: string },
  type: string,
) => ({
  data: {
    stage: 'completed' as const,
    execution: {
      kind: 'workflow-execution' as const,
      connectionId: 'local',
      namespace: 'default',
      ...run,
    },
    updateId: 'refused',
    observation: {},
    outcome: {
      type: 'failure' as const,
      failure: {
        message: 'The workflow refused the decision.',
        info: {
          type: 'application' as const,
          attributes: { type, nonRetryable: true },
        },
      },
    },
  },
});
const approve = (page: Page) => page.getByRole('button', { name: 'Approve' });
const reject = (page: Page) => page.getByRole('button', { name: 'Reject' });

// ---------------------------------------------------------------------------------------------
// The type, the lists and the head of the queue

test('[domain-view] reads its workflowType from its prop: two types render their own title, queries and items', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    approvalType,
  );
  await expect(head(page)).toContainText('approval-061');
  await expect(page.locator('main')).not.toContainText('refund-9');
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
  await expect(head(page)).toContainText('refund-9');
  await expect(page.locator('main')).not.toContainText('approval-061');
  const later = operations(requests, 'workflow.search').map(
    (request) => request.input,
  );
  expect(later).toContainEqual({
    criteria: { namespace: 'default', query: openQuery(refundType) },
    pageSize: 25,
  });
  expect(later).toContainEqual({
    criteria: { namespace: 'default', query: closedQuery(refundType) },
    pageSize: 25,
  });
});

test('[domain-view] the head of the queue shows the item that has waited longest and its decision', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  const card = head(page);
  await expect(card).toHaveAttribute('data-head', 'approval-061');
  // The contract names no summary, so an item is its workflow id, and it has waited since its run began.
  await expect(card).toContainText('approval-061');
  await expect(card).toContainText('Waiting 42 min');
  await expect(card).toContainText('Version');
  await expect(card.getByRole('link', { name: 'Run' })).toHaveAttribute(
    'href',
    `${base}/workflows/approval-061/runs/${runIdOf(types, approvalType, 'approval-061')}`,
  );
  await expect(approve(page)).toBeEnabled();
  await expect(reject(page)).toBeEnabled();
  // The rest wait under it, oldest first.
  const next = page.getByRole('heading', { level: 2, name: 'Next' });
  await expect(next).toBeVisible();
  const rest = page.locator('.next');
  await expect(rest).toContainText('approval-062');
  await expect(rest).toContainText('approval-063');
  await expect(rest.getByRole('listitem').first()).toContainText(
    'approval-062',
  );
  // The counts on the filter say how many wait and how many are decided.
  await expect(
    page.getByRole('radio', { name: 'Waiting on you (3)' }),
  ).toBeChecked();
  await expect(page.getByRole('radio', { name: 'Decided (2)' })).toBeVisible();
  // Every run is asked the contract's query, with the run it names.
  const queries = operations(requests, 'workflow.query').map(
    (request) => request.input,
  );
  expect(queries).toContainEqual({
    execution: execution(
      'approval-061',
      runIdOf(types, approvalType, 'approval-061'),
    ),
    name: contractNames.query,
    arguments: noArguments,
  });
  expect(queries).toHaveLength(5);
});

test('[domain-view] the decided list comes from closed runs, with the decision each run reports and no one named for a closed run', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  await open(page, handlers, domain(approvalType));
  await page.getByRole('radio', { name: 'Decided (2)' }).click();
  const list = page.locator('[data-decided-list]');
  await expect(list).toContainText('approval-058');
  await expect(list).toContainText('Rejected');
  await expect(list).toContainText('Nov 20, 20:58 UTC');
  await expect(list).toContainText('approval-057');
  await expect(list).toContainText('Approved');
  await expect(list).not.toContainText('by ');
  await expect(page.locator('main')).toContainText(
    'search does not say who decided a closed run',
  );
});

test('[domain-view] a run whose decision cannot be read is listed and says so, and is never the head', async ({
  page,
}) => {
  const types = world();
  types[0]!.runs[0]!.queryFails = true;
  const { handlers } = domainHandlers(types);
  await open(page, handlers, domain(approvalType));
  await expect(head(page)).toHaveAttribute('data-head', 'approval-062');
  await expect(page.locator('main')).toContainText('Not readable');
  await expect(page.locator('main')).toContainText('approval-061');
});

test('[domain-view] a run whose decision is reserved is listed as reserved and is not the head while another run can be decided', async ({
  page,
}) => {
  const types = world();
  types[0]!.runs[0]!.pending = true;
  const { handlers } = domainHandlers(types);
  await open(page, handlers, domain(approvalType));
  await expect(head(page)).toHaveAttribute('data-head', 'approval-062');
  await expect(page.locator('.next')).toContainText('Decision reserved');
});

test('[domain-view] when every waiting run has a reserved decision, the head says so and cannot be decided again', async ({
  page,
}) => {
  const types = [{ ...approvals(), runs: approvals().runs.slice(0, 1) }];
  types[0]!.runs[0]!.pending = true;
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  await expect(head(page)).toHaveAttribute('data-head', 'approval-061');
  await expect(page.locator('[data-decision-reserved]')).toBeVisible();
  await expect(approve(page)).toBeDisabled();
  await expect(reject(page)).toBeDisabled();
  expect(operations(requests, 'workflow.update')).toHaveLength(0);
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

test('[domain-view] Approve sends the decide update with the version the query reported, and the reserved run leaves the head until the application applies it', async ({
  page,
}) => {
  const types = world();
  const { handlers, control } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  await approve(page).click();
  await expect(page.locator('[data-decision-result]')).toContainText(
    'Approved approval-061. The approve decision was accepted and waits to be applied.',
  );
  const [sent] = operations(requests, 'workflow.update');
  expect(sent?.input).toEqual({
    execution: execution(
      'approval-061',
      runIdOf(types, approvalType, 'approval-061'),
    ),
    updateId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    name: contractNames.decide,
    arguments: decision(1, 'approved'),
    waitFor: 'accepted',
  });
  expect(operations(requests, 'workflow.update')).toHaveLength(1);
  expect(operations(requests, 'workflow.signal')).toHaveLength(0);
  // The lists are read again: the next run is the head and the reserved one waits, marked.
  await expect(head(page)).toHaveAttribute('data-head', 'approval-062');
  await expect(page.locator('.next')).toContainText('approval-061');
  await expect(page.locator('.next')).toContainText('Decision reserved');
  // The application releases the decision; the run closes. The page follows the head's stream, so
  // the next frame it hears reads the lists again, and the decided list says you.
  release(types[0]!.runs[0]!, 'approved');
  const decided = page.getByRole('radio', { name: /Decided \(3\)/ });
  await expect(async () => {
    control.send(itemsFrame(0));
    await expect(decided).toBeVisible({ timeout: 1000 });
  }).toPass();
  await decided.click();
  await expect(page.locator('[data-decided-list]')).toContainText(
    'approval-061',
  );
  await expect(page.locator('[data-decided-list]')).toContainText('by you');
});

test('[domain-view] Reject sends the decide update with the rejected decision', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  await reject(page).click();
  await expect(page.locator('[data-decision-result]')).toContainText(
    'Rejected approval-061. The reject decision was accepted and waits to be applied.',
  );
  const [sent] = operations(requests, 'workflow.update');
  expect(sent?.input).toEqual({
    execution: execution(
      'approval-061',
      runIdOf(types, approvalType, 'approval-061'),
    ),
    updateId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    name: contractNames.decide,
    arguments: decision(1, 'rejected'),
    waitFor: 'accepted',
  });
});

test('[domain-view] a decision carries the version its run reports, not a fixed one', async ({
  page,
}) => {
  const types = world();
  types[1]!.runs[0]!.version = 4;
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(refundType));
  await expect(head(page)).toContainText('4');
  await approve(page).click();
  await expect(page.locator('[data-decision-result]')).toContainText(
    'Approved refund-9.',
  );
  expect(operations(requests, 'workflow.update')[0]?.input).toMatchObject({
    name: contractNames.decide,
    arguments: decision(4, 'approved'),
  });
});

test('[domain-view] a decision another person made first is found before anything is sent and says so', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain(approvalType));
  await expect(approve(page)).toBeEnabled();
  // Someone else decides while this page is open: the run now answers with their decision.
  release(types[0]!.runs[0]!, 'approved');
  await approve(page).click();
  const result = page.locator('[data-decision-result]');
  await expect(result).toContainText(
    'approval-061 was decided by someone else a moment ago, so your approve decision was not sent.',
  );
  await expect(result.locator('.error-code')).toHaveText('CONFLICT');
  expect(operations(requests, 'workflow.update')).toHaveLength(0);
  // The page reads again, and the run is no longer the head.
  await expect(head(page)).toHaveAttribute('data-head', 'approval-062');
});

test("[domain-view] a decision made against a version that moved meanwhile completes as the workflow's DecisionConflict and says another person decided first, with its code after", async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(
    page,
    {
      ...handlers,
      // The version moves between the page's read and the update: the stub's validator refuses it.
      'workflow.update': (input, ...rest) => {
        types[0]!.runs[0]!.version = 2;
        return (handlers['workflow.update'] as (...all: unknown[]) => never)(
          input,
          ...rest,
        );
      },
    },
    domain(approvalType),
  );
  await approve(page).click();
  const result = page.locator('[data-decision-result]');
  await expect(result).toContainText(
    'approval-061 was decided by someone else a moment ago, so your approve decision was not applied.',
  );
  await expect(result.locator('.error-code')).toHaveText('DecisionConflict');
  const [sent] = operations(requests, 'workflow.update');
  expect(sent?.input).toMatchObject({ arguments: decision(1, 'approved') });
  expect(operations(requests, 'workflow.update')).toHaveLength(1);
  // The page reads again and now holds the version that moved.
  await expect(head(page)).toContainText('2');
  await expect(approve(page)).toBeEnabled();
});

test('[domain-view] an update the workflow refuses for another reason says it was not applied, with the failure type after', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  await open(
    page,
    {
      ...handlers,
      'workflow.update': () =>
        refusedUpdate(
          {
            workflowId: 'approval-061',
            runId: runIdOf(types, approvalType, 'approval-061'),
          },
          'ExpiredDecision',
        ),
    },
    domain(approvalType),
  );
  await approve(page).click();
  const result = page.locator('[data-decision-result]');
  await expect(result).toContainText(
    'The workflow refused the approve decision for approval-061, so it was not applied.',
  );
  await expect(result).not.toContainText('decided by someone else');
  await expect(result.locator('.error-code')).toHaveText('ExpiredDecision');
});

test('[domain-view] a send refused because the run closed meanwhile says another person decided first, with its code after', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  const { requests } = await open(
    page,
    {
      ...handlers,
      'workflow.update': () => failure('CONFLICT', 'The run already closed.'),
    },
    domain(approvalType),
  );
  await approve(page).click();
  const result = page.locator('[data-decision-result]');
  await expect(result).toContainText(
    'approval-061 was decided by someone else a moment ago, so your approve decision was not sent.',
  );
  await expect(result.locator('.error-code')).toHaveText('CONFLICT');
  expect(operations(requests, 'workflow.update')).toHaveLength(1);
});

test('[domain-view] a decision that fails says it was not sent and may be tried again, and an unknown outcome is never sent again', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  let answers = 0;
  const { requests } = await open(
    page,
    {
      ...handlers,
      'workflow.update': () => {
        answers += 1;
        return answers === 1
          ? failure('UNAVAILABLE', 'Temporal is down.')
          : {
              error: {
                code: 'UNKNOWN_OUTCOME',
                message: 'The connection dropped.',
                retry: 'do-not-retry',
                outcome: 'unknown',
              },
            };
      },
    },
    domain(approvalType),
  );
  await approve(page).click();
  const result = page.locator('[data-decision-result]');
  await expect(result).toContainText(
    'The approve decision for approval-061 was not sent. Try again.',
  );
  await expect(result.locator('.error-code')).toHaveText('UNAVAILABLE');
  await expect(approve(page)).toBeEnabled();
  await approve(page).click();
  await expect(result).toContainText(
    'It is not known whether the approve decision for approval-061 was sent.',
  );
  await expect(result.locator('.error-code')).toHaveText('UNKNOWN_OUTCOME');
  await expect(approve(page)).toBeDisabled();
  await expect(reject(page)).toBeDisabled();
  expect(operations(requests, 'workflow.update')).toHaveLength(2);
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
        'workflow.update': 'forbidden',
      }),
    },
    domain(approvalType),
  );
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
  await expect(approve(page)).toBeDisabled();
  await expect(reject(page)).toBeDisabled();
  expect(operations(requests, 'workflow.update')).toHaveLength(0);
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
  expect(operations(requests, 'workflow.update')).toHaveLength(0);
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
      runIdOf(types, approvalType, 'approval-061'),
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
  release(types[0]!.runs[0]!, 'approved');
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
  const { requests } = await open(page, handlers, domain('shipmentWorkflow'));
  const state = page.locator('[data-no-registered-contract]');
  await expect(state).toContainText('No domain view for this workflow type');
  await expect(state).toContainText('message contract is not registered');
  await expect(state.getByRole('link')).toHaveAttribute(
    'href',
    `${base}/executions?query=${encodeURIComponent("WorkflowType = 'shipmentWorkflow'")}`,
  );
  await expect(approve(page)).toHaveCount(0);
  expect(operations(requests, 'workflow.search')).toHaveLength(0);
  expect(operations(requests, 'workflow.query')).toHaveLength(0);
});

test('[domain-view] a type whose contract lacks the decide update, a type that names approve and reject instead, and a host with no manifest, have no domain view either', async ({
  page,
}) => {
  const incomplete = [{ ...approvals(), complete: false }];
  const { handlers } = domainHandlers(incomplete);
  const { requests } = await open(page, handlers, domain(approvalType));
  await expect(page.locator('[data-no-registered-contract]')).toBeVisible();
  expect(operations(requests, 'workflow.search')).toHaveLength(0);
  // Nothing in the repository declares a pair of `approve` and `reject` handlers, so a type that
  // names only those is not a registered contract.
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
                decisionMessages[0]!,
                { kind: 'signal' as const, name: 'approve', inputSchema: {} },
                { kind: 'signal' as const, name: 'reject', inputSchema: {} },
              ],
            },
          ],
        },
      }),
    },
    domain(approvalType),
  );
  await expect(page.locator('[data-no-registered-contract]')).toBeVisible();
  // A `decide` update that takes no version and decision is not the contract either.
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
                  kind: 'update' as const,
                  name: contractNames.decide,
                  inputSchema: { type: 'array', items: [] },
                  outputSchema: { type: 'string' },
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

import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  approvals,
  capabilities,
  domainHandlers,
  failure,
  itemsFrame,
  now,
  refunds,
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
import { placeholderViewports } from '../../fixtures/shared/list-placeholder.ts';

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
const approve = (page: Page) => page.getByRole('button', { name: 'Approve' });
const reject = (page: Page) => page.getByRole('button', { name: 'Reject' });

// ---------------------------------------------------------------------------------------------
// The type, the lists and the head of the queue

test('[domain-view] reads its workflowType from its prop: two types render their own title, queries and items', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain('approval'));
  await expect(page.getByRole('heading', { level: 1 })).toContainText(
    'approval',
  );
  await expect(head(page)).toContainText('$456.00 from Dana Whitfield');
  await expect(page.locator('main')).not.toContainText('Mina Park');
  const searches = operations(requests, 'workflow.search').map(
    (request) => request.input,
  );
  expect(searches).toContainEqual({
    criteria: { namespace: 'default', query: openQuery('approval') },
    pageSize: 25,
  });
  expect(searches).toContainEqual({
    criteria: { namespace: 'default', query: closedQuery('approval') },
    pageSize: 25,
  });
  // The same page at another type's address reads that type and none of the first.
  await visit(page, domain('refund'));
  await expect(page.getByRole('heading', { level: 1 })).toContainText('refund');
  await expect(head(page)).toContainText('$20.00 back to Mina Park');
  await expect(page.locator('main')).not.toContainText('Dana Whitfield');
  const later = operations(requests, 'workflow.search').map(
    (request) => request.input,
  );
  expect(later).toContainEqual({
    criteria: { namespace: 'default', query: openQuery('refund') },
    pageSize: 25,
  });
  expect(later).toContainEqual({
    criteria: { namespace: 'default', query: closedQuery('refund') },
    pageSize: 25,
  });
});

test('[domain-view] the head of the queue shows the item that has waited longest and its decision', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain('approval'));
  const card = head(page);
  await expect(card).toHaveAttribute('data-head', 'approval-061');
  await expect(card).toContainText('$456.00 from Dana Whitfield');
  await expect(card).toContainText('Waiting 42 min');
  await expect(card).toContainText('Total above the auto-approve limit');
  await expect(card).toContainText('3 items');
  await expect(card).toContainText('Portland, OR');
  await expect(
    card.getByRole('link', { name: 'approval-061' }),
  ).toHaveAttribute(
    'href',
    `${base}/workflows/approval-061/runs/${runIdOf(types, 'approval', 'approval-061')}`,
  );
  await expect(approve(page)).toBeEnabled();
  await expect(reject(page)).toBeEnabled();
  // The rest wait under it, oldest first.
  const next = page.getByRole('heading', { level: 2, name: 'Next' });
  await expect(next).toBeVisible();
  await expect(page.locator('main')).toContainText('$1,280.00 from Priya Nair');
  await expect(page.locator('main')).toContainText('$412.50 from Sam Okafor');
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
      runIdOf(types, 'approval', 'approval-061'),
    ),
    name: 'decision',
    arguments: noArguments,
  });
  expect(queries).toHaveLength(5);
});

test('[domain-view] the decided list comes from closed runs, with the outcome each run reports and no one named for a closed run', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  await open(page, handlers, domain('approval'));
  await page.getByRole('radio', { name: 'Decided (2)' }).click();
  const list = page.locator('[data-decided-list]');
  await expect(list).toContainText('$512.00 from Lee Ng');
  await expect(list).toContainText('Rejected');
  await expect(list).toContainText('approval-058');
  await expect(list).toContainText('Nov 20, 20:58 UTC');
  await expect(list).toContainText('$433.10 from Ana Costa');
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
  await open(page, handlers, domain('approval'));
  await expect(head(page)).toHaveAttribute('data-head', 'approval-062');
  await expect(page.locator('main')).toContainText('Not readable');
  await expect(page.locator('main')).toContainText('approval-061');
});

test('[domain-view] nothing waiting and nothing decided say so with a link to the type in Executions', async ({
  page,
}) => {
  const types = [{ ...approvals(), runs: [] }];
  const { handlers } = domainHandlers(types);
  await open(page, handlers, domain('approval'));
  const nothing = page.locator('[data-nothing-waiting]');
  await expect(nothing).toContainText('Nothing is waiting on you');
  await expect(nothing.getByRole('link')).toHaveAttribute(
    'href',
    `${base}/executions?query=${encodeURIComponent("WorkflowType = 'approval'")}`,
  );
  await page.getByRole('radio', { name: 'Decided (0)' }).click();
  await expect(page.locator('[data-nothing-decided]')).toContainText(
    'Nothing has been decided yet',
  );
});

// ---------------------------------------------------------------------------------------------
// The decision

test('[domain-view] Approve sends the signal the contract names, with the exact request body, and the decided run moves to the decided list as the head moves on', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain('approval'));
  await approve(page).click();
  await expect(page.locator('[data-decision-result]')).toContainText(
    'Approved approval-061. The approve signal was sent.',
  );
  const [sent] = operations(requests, 'workflow.signal');
  expect(sent?.input).toEqual({
    execution: execution(
      'approval-061',
      runIdOf(types, 'approval', 'approval-061'),
    ),
    requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    name: 'approve',
    arguments: noArguments,
  });
  expect(operations(requests, 'workflow.signal')).toHaveLength(1);
  expect(operations(requests, 'workflow.update')).toHaveLength(0);
  // The lists are read again: the next run is the head and the decided one says you.
  await expect(head(page)).toHaveAttribute('data-head', 'approval-062');
  await page.getByRole('radio', { name: /Decided \(3\)/ }).click();
  await expect(page.locator('[data-decided-list]')).toContainText(
    'approval-061',
  );
  await expect(page.locator('[data-decided-list]')).toContainText('by you');
});

test('[domain-view] Reject sends the reject signal the contract names, with the exact request body', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain('approval'));
  await reject(page).click();
  await expect(page.locator('[data-decision-result]')).toContainText(
    'Rejected approval-061. The reject signal was sent.',
  );
  const [sent] = operations(requests, 'workflow.signal');
  expect(sent?.input).toEqual({
    execution: execution(
      'approval-061',
      runIdOf(types, 'approval', 'approval-061'),
    ),
    requestId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    name: 'reject',
    arguments: noArguments,
  });
});

test('[domain-view] a contract that names an update sends workflow.update for Approve and for Reject, with the exact request body', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain('refund'));
  await approve(page).click();
  await expect(page.locator('[data-decision-result]')).toContainText(
    'Approved refund-9. The approve update was accepted.',
  );
  const [sent] = operations(requests, 'workflow.update');
  expect(sent?.input).toEqual({
    execution: execution('refund-9', runIdOf(types, 'refund', 'refund-9')),
    updateId: expect.stringMatching(/^[0-9a-f-]{36}$/),
    name: 'approve',
    arguments: noArguments,
    waitFor: 'accepted',
  });
  expect(operations(requests, 'workflow.signal')).toHaveLength(0);
  const second = world();
  const again = domainHandlers(second);
  const stub = await open(page, again.handlers, domain('refund'));
  await reject(page).click();
  await expect(page.locator('[data-decision-result]')).toContainText(
    'Rejected refund-9. The reject update was accepted.',
  );
  expect(operations(stub.requests, 'workflow.update')[0]?.input).toMatchObject({
    name: 'reject',
  });
});

test('[domain-view] a decision another person made first is found before anything is sent and says so', async ({
  page,
}) => {
  const types = world();
  const { handlers } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain('approval'));
  await expect(approve(page)).toBeEnabled();
  // Someone else decides while this page is open: the run now answers with their outcome.
  types[0]!.runs[0]!.outcome = 'Approved';
  types[0]!.runs[0]!.decidedBy = 'ops-oncall';
  await approve(page).click();
  const result = page.locator('[data-decision-result]');
  await expect(result).toContainText(
    'approval-061 was decided by ops-oncall a moment ago, so your approve signal was not sent.',
  );
  await expect(result.locator('.error-code')).toHaveText('CONFLICT');
  expect(operations(requests, 'workflow.signal')).toHaveLength(0);
  // The page reads again, and the run is no longer the head.
  await expect(head(page)).toHaveAttribute('data-head', 'approval-062');
});

test('[domain-view] a send refused because the run was decided meanwhile says another person decided first, with its code after', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  const { requests } = await open(
    page,
    {
      ...handlers,
      'workflow.signal': () => failure('CONFLICT', 'The run already closed.'),
    },
    domain('approval'),
  );
  await approve(page).click();
  const result = page.locator('[data-decision-result]');
  await expect(result).toContainText(
    'approval-061 was decided by someone else a moment ago, so your approve signal was not sent.',
  );
  await expect(result.locator('.error-code')).toHaveText('CONFLICT');
  expect(operations(requests, 'workflow.signal')).toHaveLength(1);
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
      'workflow.signal': () => {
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
    domain('approval'),
  );
  await approve(page).click();
  const result = page.locator('[data-decision-result]');
  await expect(result).toContainText(
    'The approve signal for approval-061 was not sent. Try again.',
  );
  await expect(result.locator('.error-code')).toHaveText('UNAVAILABLE');
  await expect(approve(page)).toBeEnabled();
  await approve(page).click();
  await expect(result).toContainText(
    'It is not known whether the approve signal for approval-061 was sent.',
  );
  await expect(result.locator('.error-code')).toHaveText('UNKNOWN_OUTCOME');
  await expect(approve(page)).toBeDisabled();
  await expect(reject(page)).toBeDisabled();
  expect(operations(requests, 'workflow.signal')).toHaveLength(2);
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
        'workflow.signal': 'forbidden',
      }),
    },
    domain('approval'),
  );
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
  await expect(approve(page)).toBeDisabled();
  await expect(reject(page)).toBeDisabled();
  expect(operations(requests, 'workflow.signal')).toHaveLength(0);
});

test('[domain-view] on a plan-required host a decision is held, since a signal has no plan, and nothing is sent', async ({
  page,
}) => {
  const { handlers } = domainHandlers(world());
  const { requests } = await open(
    page,
    {
      ...handlers,
      'connection.capabilities': capabilities({}, 'plan-required'),
    },
    domain('approval'),
  );
  await expect(
    page.locator('[data-capability-kind="plan-required"]'),
  ).toBeVisible();
  await expect(approve(page)).toBeDisabled();
  await expect(reject(page)).toBeDisabled();
  expect(operations(requests, 'workflow.signal')).toHaveLength(0);
  expect(operations(requests, 'plan.prepare')).toHaveLength(0);
});

// ---------------------------------------------------------------------------------------------
// Live updates

test('[domain-view] the lists update from workflow-stream.poll without a reload', async ({
  page,
}) => {
  const types = world();
  const { handlers, control } = domainHandlers(types);
  const { requests } = await open(page, handlers, domain('approval'));
  await expect(head(page)).toHaveAttribute('data-head', 'approval-061');
  // The page follows the head run's stream: one poll is held open for it.
  await expect
    .poll(() => operations(requests, 'workflow-stream.poll').length)
    .toBe(1);
  expect(operations(requests, 'workflow-stream.poll')[0]?.input).toEqual({
    execution: execution(
      'approval-061',
      runIdOf(types, 'approval', 'approval-061'),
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
  types[0]!.runs[0]!.outcome = 'Approved';
  types[0]!.runs[0]!.decidedBy = 'ops-oncall';
  types[0]!.runs[0]!.closedMinutes = 0;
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
    domain('approval'),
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
  const { requests } = await open(page, handlers, domain('shipment'));
  const state = page.locator('[data-no-registered-contract]');
  await expect(state).toContainText('No domain view for this workflow type');
  await expect(state).toContainText('message contract is not registered');
  await expect(state.getByRole('link')).toHaveAttribute(
    'href',
    `${base}/executions?query=${encodeURIComponent("WorkflowType = 'shipment'")}`,
  );
  await expect(approve(page)).toHaveCount(0);
  expect(operations(requests, 'workflow.search')).toHaveLength(0);
  expect(operations(requests, 'workflow.query')).toHaveLength(0);
});

test('[domain-view] a type whose contract lacks the decision handlers, and a host with no manifest, have no domain view either', async ({
  page,
}) => {
  const incomplete = [{ ...approvals(), complete: false }];
  const { handlers } = domainHandlers(incomplete);
  const { requests } = await open(page, handlers, domain('approval'));
  await expect(page.locator('[data-no-registered-contract]')).toBeVisible();
  expect(operations(requests, 'workflow.search')).toHaveLength(0);
  const absent = domainHandlers(world());
  await open(
    page,
    {
      ...absent.handlers,
      'application.describe': () =>
        failure('UNSUPPORTED', 'This host has no manifest.'),
    },
    domain('approval'),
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
    domain('approval'),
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
    domain('approval'),
  );
  await expect(page.locator('[data-read-failure="UNAVAILABLE"]')).toContainText(
    'Visibility is down.',
  );
});

test('[domain-view] the title is the workflowType in the address, in monospace', async ({
  page,
}) => {
  const { handlers } = domainHandlers([approvals(), refunds(), unregistered()]);
  await open(page, handlers, domain('approval'));
  const title = page.getByRole('heading', { level: 1 });
  await expect(title.locator('code')).toHaveText('approval');
  await expect(title.getByText('Workflow type', { exact: true })).toBeVisible();
  const face = (locator: Locator) =>
    locator.evaluate((element) => getComputedStyle(element).fontFamily);
  expect(await face(title.locator('code'))).toMatch(/mono/i);
});

test('[domain-view] has no layout problems', async ({ page }) => {
  const { handlers } = domainHandlers(world());
  await open(page, handlers, domain('approval'));
  await expect(loaded(page)).toBeVisible();
  await assertNoOverlap(page);
  await page.getByRole('radio', { name: 'Decided (2)' }).click();
  await expect(page.locator('[data-decided-list]')).toBeVisible();
  await assertNoOverlap(page);
});

// ---------------------------------------------------------------------------------------------
// Edges and placeholders

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`[domain-view] the facts and the listed items start on the heading's edge at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    const { handlers } = domainHandlers(world());
    await open(page, handlers, domain('approval'));
    await expect(head(page)).toBeVisible();
    const measure = () =>
      page.evaluate(() => {
        const textEdge = (element: Element) => {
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

for (const viewport of placeholderViewports) {
  test(`[domain-view] the loading placeholder holds the header and the blocks where the loaded page puts them at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    let release: () => void = () => undefined;
    const wait = new Promise<void>((resolve) => (release = resolve));
    const { handlers } = domainHandlers(world());
    await open(
      page,
      {
        ...handlers,
        'application.describe': async (input) => {
          await wait;
          return handlers['application.describe']!(input);
        },
      },
      domain('approval'),
    );
    await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
    const measure = () =>
      page.evaluate(() => {
        const box = (element: Element | null | undefined) => {
          const rect = element?.getBoundingClientRect();
          return rect === undefined
            ? { top: NaN, height: NaN }
            : { top: rect.top + scrollY, height: rect.height };
        };
        return {
          title: box(document.querySelector('.cinder-page-header')),
          gate: box(document.querySelector('[data-state-gate]')),
        };
      });
    const holding = await measure();
    release();
    // Only the loaded page carries the marker, so the spec waits on it and never on the placeholder.
    await expect(loaded(page)).toBeVisible();
    const held = await measure();
    expect(
      Math.abs(holding.title.height - held.title.height),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(holding.gate.top - held.gate.top),
      `the page starts ${holding.gate.top} loading and ${held.gate.top} loaded`,
    ).toBeLessThanOrEqual(2);
    // The loaded page is three waiting runs and two decided: the placeholder's content height holds
    // within 3% for that, and a type with another count is the named exception.
    expect(
      Math.abs(holding.gate.height - held.gate.height) / held.gate.height,
      `the page is ${holding.gate.height}px loading and ${held.gate.height}px loaded`,
    ).toBeLessThanOrEqual(0.03);
  });
}

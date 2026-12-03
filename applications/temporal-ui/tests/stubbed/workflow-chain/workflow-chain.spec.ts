import { expect, test, type Page } from '@playwright/test';
import {
  installGatewayStub,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import {
  runHandlers,
  runPath,
  scenarios,
} from '../../fixtures/run-now/run-stubs.ts';
import {
  buildMoves,
  chainHandlers,
  chainPath,
  runIdOf,
  shortChain,
  inlineShortOf,
  shortOf,
  workflowId,
  type ChainOptions,
} from '../../fixtures/workflow-chain/stub-data.ts';

async function open(
  page: Page,
  options: ChainOptions,
  handlers: StubHandlers = {},
  path = chainPath,
) {
  const stub = await installGatewayStub(page, {
    ...chainHandlers(options),
    ...handlers,
  });
  await visit(page, path);
  await expect(
    page.getByRole('heading', { level: 1, name: workflowId }),
  ).toBeVisible();
  return stub;
}

const timeline = (page: Page) =>
  page.getByRole('list', { name: 'Runs in this chain' });

test('[workflow-chain] reads the chain, the runs, the trace and each run description', async ({
  page,
}) => {
  const stub = await open(page, { runs: shortChain });
  await expect(timeline(page).getByText(`Run ${shortOf(3)}`)).toBeVisible();
  await expect
    .poll(() => new Set(stub.requests.map((request) => request.operation)).size)
    .toBeGreaterThanOrEqual(4);
  const operations = new Set(stub.requests.map((request) => request.operation));
  expect([...operations].sort()).toEqual([
    'namespace.list',
    'workflow.describe',
    'workflow.search',
    'workflow.trace',
  ]);
  const chainRead = stub.requests.find(
    (request) =>
      request.operation === 'workflow.describe' &&
      (request.input as { selector: { kind: string } }).selector.kind ===
        'workflow-chain',
  );
  expect(chainRead?.input).toEqual({
    selector: {
      kind: 'workflow-chain',
      connectionId: 'local',
      namespace: 'default',
      workflowId,
    },
  });
  const search = stub.requests.find(
    (request) => request.operation === 'workflow.search',
  );
  expect(search?.input).toMatchObject({
    criteria: { namespace: 'default', query: `WorkflowId = '${workflowId}'` },
  });
});

test('[workflow-chain] a trace that stopped at its run limit names maxRuns and maxEventsPerRun and says which runs were not read', async ({
  page,
}) => {
  await open(page, { runs: buildMoves });
  const callout = page.getByRole('complementary', {
    name: 'The trace stopped early',
  });
  await expect(callout).toContainText('It inspected 8 of 9 runs');
  await expect(callout).toContainText('maxRuns is 8');
  await expect(callout).toContainText('The oldest run is not inspected');
  await expect(callout).toContainText('maxRuns');
  await expect(callout).toContainText('maxEventsPerRun');
  // The callout says which runs were not read once; no run repeats it.
  await expect(timeline(page).getByText(/Not inspected/)).toHaveCount(0);
  await expect(callout.locator('code')).toHaveCount(3);
});

test('[workflow-chain] a trace read to the end of every run says it is complete', async ({
  page,
}) => {
  await open(page, { runs: shortChain });
  await expect(page.getByText('The trace is complete')).toBeVisible();
  await expect(page.getByText('The trace stopped early')).toHaveCount(0);
  // The limits are the Trace limits select's to say; the callout does not repeat them.
  await expect(page.getByText(/Limits: maxRuns/)).toHaveCount(0);
  await expect(page.getByText('Every run was read to its end.')).toBeVisible();
});

test('[workflow-chain] a chain whose newest run is open does not say every run was read to its end', async ({
  page,
}) => {
  await open(page, {
    runs: [
      {
        number: 1,
        events: 11,
        build: { deployment: 'accounts', buildId: '2026.11.13' },
      },
      { number: 2, status: 'running', events: 3 },
    ],
  });
  await expect(page.getByText('The trace read every run so far')).toBeVisible();
  await expect(page.getByText('The trace is complete')).toHaveCount(0);
  await expect(page.getByText(/read to its end/)).toHaveCount(0);
  await expect(
    page.getByText(/a later Event can add a relation/),
  ).toBeVisible();
});

test('[workflow-chain] a value that is the same on every row is said once, not on every run and every relation', async ({
  page,
}) => {
  await open(page, { runs: shortChain });
  const runs = timeline(page);
  // Every earlier run continued as new, so the rail says so once and no run repeats the badge.
  await expect(
    page.getByRole('complementary', { name: 'Chain details' }),
  ).toContainText('3, each one but the last');
  await expect(runs.getByText('Continued as new')).toHaveCount(0);
  await expect(runs.getByText(/Closed by Event/)).toHaveCount(0);
  // Every edge is a successor, so where the relations are a table there is no Relation column and
  // the footnote names it. Stacked on a phone each row keeps Successor as its title, so the labels
  // under it (From run, To run) still read as labels.
  const table = page.getByRole('table', { name: 'Relations between runs' });
  const stacked = (page.viewportSize()?.width ?? 1280) < 640;
  if (stacked) {
    await expect(table.getByText('Successor').first()).toBeVisible();
    await expect(table.getByText('From run').first()).toBeVisible();
  } else {
    await expect(
      table.getByRole('columnheader', { name: 'Relation' }),
    ).toBeHidden();
    await expect(table.getByText('Successor').first()).toBeHidden();
  }
  await expect(page.getByText(/^A successor is read from/)).toHaveCount(1);
  await expect(page.getByText(/parent and child relation/)).toHaveCount(0);
});

test('[workflow-chain] choosing tighter limits reads the trace again with them and keeps the choice in the address', async ({
  page,
}) => {
  const stub = await open(page, { runs: shortChain });
  await page.getByLabel('Trace limits').selectOption('tight');
  await expect(page.getByText('The trace stopped early')).toBeVisible();
  await expect(page).toHaveURL(/trace=tight/);
  const traces = stub.requests.filter(
    (request) => request.operation === 'workflow.trace',
  );
  expect(traces.at(-1)?.input).toMatchObject({
    maxRuns: 8,
    maxEventsPerRun: 10,
  });
  // The callout counts the runs cut off at the limit once; no run repeats it.
  await expect(
    page.getByRole('complementary', { name: 'The trace stopped early' }),
  ).toContainText('cut off at 10 events');
  await expect(timeline(page).getByText(/History partial/)).toHaveCount(0);
});

test('[workflow-chain] a chain that is still running shows its Current run and a build that is not yet known', async ({
  page,
}) => {
  await open(page, {
    runs: [
      {
        number: 1,
        events: 11,
        build: { deployment: 'accounts', buildId: '2026.11.13' },
      },
      { number: 2, status: 'running', events: 3 },
    ],
  });
  const newest = timeline(page).locator(`[data-run-id="${runIdOf(2)}"]`);
  await expect(newest).toContainText('Running');
  // The current run is said once, by the chain's facts, and not again on its line.
  await expect(newest).not.toContainText('Current run');
  await expect(
    page
      .getByRole('complementary', { name: 'Chain details' })
      .getByRole('link', { name: /Current run/ }),
  ).toHaveAttribute('href', new RegExp(`/runs/${runIdOf(2)}$`));
  await expect(page.getByText('Current run', { exact: true })).toHaveCount(1);
  await expect(newest).toContainText('3 events');
  await expect(newest).toContainText(
    'Build not known yet: this run has not completed a workflow task',
  );
  // A running run says so once, by its badge: no sentence under it says it again.
  await expect(newest).not.toContainText('Still open');
  await expect(
    timeline(page).locator(`[data-run-id="${runIdOf(1)}"]`),
  ).not.toContainText('Current run');
});

test('[workflow-chain] a chain of one run says its event count, its run and its run count once, on the run line, which links to the run, and the rail repeats none of them', async ({
  page,
}) => {
  await open(page, { runs: [{ number: 1, status: 'running', events: 3 }] });
  const rail = page.getByRole('complementary', { name: 'Chain details' });
  const line = timeline(page).locator(`[data-run-id="${runIdOf(1)}"]`);
  await expect(line).toContainText('3 events');
  await expect(
    timeline(page).getByRole('link', { name: `Open run ${shortOf(1)}` }),
  ).toHaveAttribute('href', new RegExp(`/runs/${runIdOf(1)}$`));
  await expect(rail).not.toContainText('Events across all runs');
  // The run is the one line beside the rail: the rail has no Runs count and no Current run, and
  // the short run id is on the page once.
  await expect(rail.getByText('Runs', { exact: true })).toHaveCount(0);
  await expect(rail.getByText('Current run', { exact: true })).toHaveCount(0);
  await expect(rail.getByText(shortOf(1))).toHaveCount(0);
  await expect(page.getByText(shortOf(1))).toHaveCount(1);
});

test('[workflow-chain] a run that has not completed a workflow task says its build is not known and draws no build change', async ({
  page,
}) => {
  await open(page, {
    runs: [
      {
        number: 1,
        events: 11,
        build: { deployment: 'accounts', buildId: '2026.11.13' },
      },
      { number: 2, status: 'running', events: 2 },
    ],
  });
  await expect(page.getByText('Build not known yet')).toHaveCount(1);
  await expect(page.getByText(/Build changed from/)).toHaveCount(0);
});

test('[workflow-chain] a separator marks only the places where neighbouring builds differ, and the builds come from the descriptions', async ({
  page,
}) => {
  await open(page, { runs: buildMoves });
  await expect(page.getByText(/^Build changed from/)).toHaveCount(2);
  await expect(
    page.getByText('Build changed from 2026.11.13 to 2026.11.20'),
  ).toBeVisible();
  await expect(
    page.getByText('Build changed from 2026.11.06 to 2026.11.13'),
  ).toBeVisible();
  const rail = page.getByRole('complementary', { name: 'Chain details' });
  await expect(rail).toContainText(
    '2026.11.06 for 3 runs, then 2026.11.13 for 4 runs, then 2026.11.20 for 2 runs',
  );
  await expect(rail.getByText('Build changes')).toBeVisible();
});

test('[workflow-chain] other builds in the descriptions give other separators and other labels', async ({
  page,
}) => {
  await open(page, {
    runs: [
      {
        number: 1,
        events: 11,
        build: { deployment: 'accounts', buildId: 'alpha' },
      },
      {
        number: 2,
        events: 11,
        build: { deployment: 'accounts', buildId: 'alpha' },
      },
      {
        number: 3,
        status: 'completed',
        events: 11,
        build: { deployment: 'accounts', buildId: 'beta' },
      },
    ],
  });
  await expect(
    page.getByText('Build changed from alpha to beta'),
  ).toBeVisible();
  await expect(page.getByText(/^Build changed from/)).toHaveCount(1);
  await expect(page.getByText('2026.11')).toHaveCount(0);
});

const agedOutRuns: ChainOptions['runs'] = [
  { number: 1, agedOut: true },
  { number: 2, agedOut: true },
  {
    number: 3,
    events: 11,
    build: { deployment: 'accounts', buildId: '2026.11.13' },
  },
  {
    number: 4,
    status: 'completed',
    events: 11,
    build: { deployment: 'accounts', buildId: '2026.11.20' },
  },
];

// Cinder drops the gap under a title when the sentence is bare text, so the sentence sits in an
// element and every callout keeps the gap, with inline code in it (moves) or without (aged out).
for (const [name, runs] of [
  ['with inline code', buildMoves],
  ['without inline code', agedOutRuns],
] as const)
  test(`[workflow-chain] a callout sentence ${name} sits the same distance under its title`, async ({
    page,
  }) => {
    await open(page, { runs });
    const callouts = page.locator('main .cinder-callout');
    await expect(callouts.first()).toBeVisible();
    const gaps = await callouts.evaluateAll((elements) =>
      elements.map((element) => {
        const title = element.querySelector('.cinder-callout__title');
        const body = title?.nextElementSibling;
        if (!title || !body)
          throw new Error('A callout has no sentence element');
        return Math.round(
          body.getBoundingClientRect().top -
            title.getBoundingClientRect().bottom,
        );
      }),
    );
    expect(gaps.length).toBeGreaterThan(0);
    // The title's own 4px margin plus the sentence's leading; bare text drops the margin and reads
    // as about 1px.
    for (const gap of gaps) {
      expect(gap, `gaps ${gaps.join(', ')}`).toBeGreaterThanOrEqual(4);
      expect(gap, `gaps ${gaps.join(', ')}`).toBeLessThanOrEqual(6);
    }
  });

test('[workflow-chain] a chain whose earlier runs aged out of retention says where the build changed is not known', async ({
  page,
}) => {
  await open(page, {
    runs: [
      { number: 1, agedOut: true },
      { number: 2, agedOut: true },
      {
        number: 3,
        events: 11,
        build: { deployment: 'accounts', buildId: '2026.11.13' },
      },
      {
        number: 4,
        status: 'completed',
        events: 11,
        build: { deployment: 'accounts', buildId: '2026.11.20' },
      },
    ],
  });
  await expect(
    page.getByText('Earlier runs aged out of retention'),
  ).toBeVisible();
  await expect(
    page.getByText(
      '2 runs have no History left, so where the build changed before it is not known.',
    ),
  ).toBeVisible();
  const oldest = timeline(page).locator(`[data-run-id="${runIdOf(1)}"]`);
  await expect(oldest.getByText(/aged out/)).toHaveCount(0);
  await expect(oldest.getByText('Build not known')).toHaveCount(0);
  // The trace callout counts only the runs it read, and offers no limit that would read an aged-out run.
  const callout = page.getByRole('complementary', {
    name: 'The trace could not read every run',
  });
  await expect(callout).not.toContainText('It inspected');
  // The neutral callout above the runs already says two runs have no History; the trace callout
  // does not say it a second time.
  await expect(callout).not.toContainText('no readable History');
  await expect(callout).not.toContainText('Raise');
  // Only the two runs whose builds were read are compared.
  await expect(page.getByText(/^Build changed from/)).toHaveCount(1);
});

test('[workflow-chain] a chain that never used worker versioning shows no builds at all', async ({
  page,
}) => {
  await open(page, {
    runs: [
      { number: 1, events: 11 },
      { number: 2, events: 11 },
      { number: 3, status: 'completed', events: 11 },
    ],
  });
  await expect(
    page.getByText(
      'No run of this chain reported a worker build, so none is shown.',
    ),
  ).toBeVisible();
  await expect(page.getByText(/Build changed from/)).toHaveCount(0);
  const rail = page.getByRole('complementary', { name: 'Chain details' });
  await expect(rail.getByText('Build changes')).toHaveCount(0);
  await expect(rail.getByText('Builds, oldest first')).toHaveCount(0);
  await expect(page.getByText('Build not known')).toHaveCount(0);
});

test('[workflow-chain] each edge links to the run and Event that established it, and the History tab opens on that Event', async ({
  page,
}) => {
  await open(
    page,
    { runs: shortChain },
    {
      // The History tab reads the run's events; this chain has none to give.
      'history.page': async (input) => ({
        data: {
          execution: (input as { execution: unknown }).execution,
          source: 'history',
          entries: [],
        },
      }),
    },
  );
  const table = page.getByRole('table', { name: 'Relations between runs' });
  const link = table.getByRole('link', {
    name: `Event 11 in run ${inlineShortOf(1)}`,
  });
  const base = `${chainPath}/runs/${runIdOf(1)}/history`;
  await expect(link).toHaveAttribute('href', `${base}?event=11`);
  await expect(
    table.getByRole('link', { name: `Event 11 in run ${inlineShortOf(2)}` }),
  ).toHaveAttribute('href', `${chainPath}/runs/${runIdOf(2)}/history?event=11`);
  await visit(page, `${base}?event=11`);
  await expect(page.locator('[data-run-history]')).toBeVisible();
  await expect(page.locator('[data-route-status="unbuilt"]')).toHaveCount(0);
});

test('[workflow-chain] the runs in the relations table link to their run page, which is the run frame with its Now page', async ({
  page,
}) => {
  await open(page, { runs: shortChain });
  const table = page.getByRole('table', { name: 'Relations between runs' });
  const from = table.getByRole('link', { name: shortOf(1), exact: true });
  await expect(from).toHaveAttribute('href', `${chainPath}/runs/${runIdOf(1)}`);
  // The run page reads the run, so it is answered by the run's own stub.
  await installGatewayStub(page, runHandlers(scenarios.open).handlers);
  await visit(page, runPath());
  await expect(page.locator('[data-run-frame]')).toBeVisible();
  await expect(page.getByText(/^Waiting on activity/)).toBeVisible();
  await expect(page.locator('[data-route-status="unbuilt"]')).toHaveCount(0);
});

test('[workflow-chain] the rail links the workflow type and the runs to Executions filtered by what they share', async ({
  page,
}) => {
  await open(page, { runs: shortChain });
  const rail = page.getByRole('complementary', { name: 'Chain details' });
  const typeLink = rail.getByRole('link', { name: /Workflow type/ });
  await expect(typeLink).toHaveAttribute(
    'href',
    `/connections/local/namespaces/default/executions?query=${encodeURIComponent("WorkflowType = 'account'")}`,
  );
  await expect(rail.getByRole('link', { name: /Runs/ })).toHaveAttribute(
    'href',
    `/connections/local/namespaces/default/executions?query=${encodeURIComponent(`WorkflowId = '${workflowId}'`)}`,
  );
  await expect(rail).toContainText('3, each one but the last');
  await expect(rail).toContainText('Events across all runs');
  await expect(rail).toContainText('33');
});

test('[workflow-chain] a workflow id that has no run says so instead of drawing an empty chain', async ({
  page,
}) => {
  await installGatewayStub(page, {
    ...chainHandlers({ runs: shortChain }),
    'workflow.describe': () => ({
      error: {
        code: 'NOT_FOUND',
        message: 'Workflow execution not found.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await visit(page, chainPath);
  await expect(
    page.getByRole('heading', { level: 2, name: 'No workflow with this id' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: 'Read again' })).toHaveCount(0);
});

test('[workflow-chain] a trace that could not be read keeps the runs and says what failed', async ({
  page,
}) => {
  await open(page, { runs: shortChain, traceFails: 'UNAVAILABLE' });
  await expect(
    page.getByRole('complementary', { name: 'The trace could not be read' }),
  ).toBeVisible();
  await expect(timeline(page).getByText(`Run ${shortOf(3)}`)).toBeVisible();
  // The callout says so once; no run repeats it.
  await expect(
    timeline(page).getByText('Not inspected: the trace could not be read'),
  ).toHaveCount(0);
  await expect(
    page.getByRole('table', { name: 'Relations between runs' }),
  ).toHaveCount(0);
  // On a touch screen the button to read again and the copy button are 44px targets.
  if (await page.evaluate(() => matchMedia('(any-pointer: coarse)').matches)) {
    // The copy button is painted 44px tall; the shared Read again button is Cinder's small face
    // with its 44px hit region, as on every other page's failure callout.
    const copy = await page
      .getByRole('button', { name: 'Copy Current run' })
      .boundingBox();
    expect(copy?.height).toBeGreaterThanOrEqual(44);
    // Measured, not read from an attribute: how many pixels above and below the centre of the
    // button still land on it.
    const reach = await page
      .getByRole('button', { name: 'Read again' })
      .evaluate((element) => {
        const rectangle = element.getBoundingClientRect();
        const x = rectangle.left + rectangle.width / 2;
        const y = rectangle.top + rectangle.height / 2;
        const hits = (offset: number) => {
          const found = document.elementFromPoint(x, y + offset);
          return found !== null && element.contains(found);
        };
        let above = 0;
        let below = 0;
        while (hits(-(above + 1)) && above < 60) above += 1;
        while (hits(below + 1) && below < 60) below += 1;
        return above + below + 1;
      });
    expect(reach).toBeGreaterThanOrEqual(44);
  }
});

test('[workflow-chain] a listing that failed keeps the newest run and says what failed', async ({
  page,
}) => {
  await open(page, { runs: shortChain, listingFails: 'UNAVAILABLE' });
  await expect(
    page.getByRole('complementary', {
      name: 'The list of runs could not be read',
    }),
  ).toBeVisible();
  await expect(timeline(page).getByText(`Run ${shortOf(3)}`)).toBeVisible();
});

test('[workflow-chain] a run whose description is refused says its build is not known and why', async ({
  page,
}) => {
  await open(
    page,
    { runs: shortChain },
    {
      'workflow.describe': (input) => {
        const { selector } = input as {
          selector: { kind: string; runId?: string };
        };
        if (
          selector.kind === 'workflow-execution' &&
          selector.runId === runIdOf(2)
        )
          return {
            error: {
              code: 'UNAVAILABLE',
              message: 'Temporal is down.',
              retry: 'safe-to-retry',
              outcome: 'not-dispatched',
            },
          };
        return chainHandlers({ runs: shortChain })['workflow.describe']?.(
          input,
        ) as never;
      },
    },
  );
  await expect(
    timeline(page).locator(`[data-run-id="${runIdOf(2)}"]`),
  ).toContainText('Build not known: the run could not be described.');
  await expect(
    timeline(page)
      .locator(`[data-run-id="${runIdOf(2)}"]`)
      .locator('code[data-error-code="UNAVAILABLE"]'),
  ).toBeVisible();
});

test('[workflow-chain] has no layout problems on the workflow chain route', async ({
  page,
}) => {
  await open(page, { runs: buildMoves });
  await expect(
    page.getByRole('table', { name: 'Relations between runs' }),
  ).toBeVisible();
  await assertNoOverlap(page);
});

test('[workflow-chain] on a phone each relation is a labelled stacked row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, { runs: shortChain });
  const table = page.getByRole('table', { name: 'Relations between runs' });
  await expect(table).toBeVisible();
  const labelled = await table
    .locator('td[data-cinder-stack-label]')
    .evaluateAll((cells) =>
      cells.map((cell) => cell.getAttribute('data-cinder-stack-label')),
    );
  expect(labelled).toEqual(
    expect.arrayContaining(['From run', 'To run', 'Established by']),
  );
  await assertNoOverlap(page);
});

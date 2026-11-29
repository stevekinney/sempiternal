import { expect, test } from '@playwright/test';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import {
  asOf,
  baseHandlers,
  entry,
  namespace,
  orders,
  path,
  searchBy,
  searchPages,
  savedView,
  standaloneHandlers,
  viewStore,
} from '../../fixtures/executions/stub-data.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { hold } from '../../support/hold.ts';
import { visit } from '../../support/navigation.ts';
import {
  chooseSegment,
  expectQuery,
  open,
  rowCount,
  searchField,
  table,
  typeQuery,
} from './support.ts';

test('[executions] has no layout problems on the namespace executions route', async ({
  page,
}) => {
  await open(page, searchPages([orders(25), orders(25, 26)]));
  await expect(rowCount(page)).toHaveCount(25);
  await assertNoOverlap(page);
  await page.getByRole('button', { name: 'Load more' }).dispatchEvent('click');
  await expect(rowCount(page)).toHaveCount(50);
  await assertNoOverlap(page);
});

test('[executions] a query the server rejects shows the server message and keeps the typed query', async ({
  page,
}) => {
  await open(
    page,
    searchBy((query) =>
      query.includes('Nope')
        ? {
            error: {
              code: 'INVALID_INPUT',
              message: 'invalid query: unable to find SearchAttribute "Nope"',
              retry: 'do-not-retry',
              outcome: 'not-dispatched',
            },
          }
        : { data: { entries: orders(3) } },
    ),
  );
  await typeQuery(page, "Nope = 'x'");
  await expect(
    page.getByText('Invalid query: unable to find SearchAttribute "Nope"'),
  ).toBeVisible();
  // The server's answer says it once; the box's own prediction does not repeat it.
  await expect(page.getByText(/is not reported by this namespace/)).toHaveCount(
    0,
  );
  // The box is in its error state and has focus, so the person lands where the fix is.
  await expect(
    page.getByRole('textbox', { name: 'Visibility query' }),
  ).toHaveAttribute('aria-invalid', 'true');
  await expect(
    page.getByRole('textbox', { name: 'Visibility query' }),
  ).toBeFocused();
  await expectQuery(page, "Nope = 'x'");
  await expect(page).toHaveURL(/query=Nope/);
  await expect(table(page)).toHaveCount(0);
  await expect(page.getByText('No workflow runs match')).toHaveCount(0);
});

test('[executions] a query with no results shows the empty state and a way to clear the filter', async ({
  page,
}) => {
  await open(
    page,
    searchBy((query) => ({
      data: { entries: query === '' ? orders(3) : [] },
    })),
  );
  await typeQuery(page, "WorkflowType = 'ghost'");
  await expect(page.getByText('No workflow runs match')).toBeVisible();
  await expect(table(page)).toHaveCount(0);
  await page.getByRole('button', { name: 'Clear filters' }).click();
  await expect(rowCount(page)).toHaveCount(3);
  await expectQuery(page, '');
});

test('[executions] the query round-trips through the address and survives a reload', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, searchPages([orders(4)], calls as never));
  await typeQuery(page, "WorkflowType = 'order'");
  await expect(page).toHaveURL(
    /query=WorkflowType\+%3D\+%27order%27|query=WorkflowType%20%3D%20%27order%27/,
  );
  await expect
    .poll(() => calls.map((call) => call.criteria.query))
    .toContain("WorkflowType = 'order'");
  await visit(page, page.url());
  await expectQuery(page, "WorkflowType = 'order'");
  await expect(rowCount(page)).toHaveCount(4);
});

test('[executions] a half-typed query is not sent until Enter', async ({
  page,
}) => {
  const calls: { criteria: { query: string } }[] = [];
  await open(page, searchPages([orders(4)], calls as never));
  await expect(rowCount(page)).toHaveCount(4);
  const before = calls.length;
  await typeQuery(page, "WorkflowType = 'or", false);
  await page.waitForTimeout(400);
  expect(calls).toHaveLength(before);
});

const deployment = (build: string, count = 3) =>
  Array.from({ length: count }, (_, index) =>
    entry({
      workflowId: `order-${100 + index}`,
      run: 100 + index,
      attributes: { TemporalWorkerDeploymentVersion: `orders:${build}` },
    }),
  );

for (const build of ['2026.11.06', '2026.11.20-rc1']) {
  test(`[executions] a query on a Worker Deployment Version shows the pinned build read from the rows (${build})`, async ({
    page,
  }) => {
    await open(
      page,
      searchBy(() => ({ data: { entries: deployment(build) } })),
      `${path}?query=${encodeURIComponent("TemporalWorkerDeploymentVersion = 'orders:" + build + "'")}`,
    );
    await expect(
      page.getByText(
        `This query lists the open runs still pinned to orders ${build}.`,
      ),
    ).toBeVisible();
    await expect(
      page.getByText('When it returns nothing, the version has drained.'),
    ).toBeVisible();
    await expect(rowCount(page)).toHaveCount(3);
  });
}

test('[executions] the pinned caption reads the build from the rows, not from the query', async ({
  page,
}) => {
  await open(
    page,
    searchBy(() => ({ data: { entries: deployment('2026.12.01') } })),
    `${path}?query=${encodeURIComponent("TemporalWorkerDeploymentVersion = 'orders:2026.11.06'")}`,
  );
  await expect(
    page.getByText(
      'This query lists the open runs still pinned to orders 2026.12.01.',
    ),
  ).toBeVisible();
  await expect(page.getByText('orders 2026.11.06')).toHaveCount(0);
});

test('[executions] a query on a schedule id shows the schedule link', async ({
  page,
}) => {
  await open(
    page,
    searchBy(() => ({ data: { entries: orders(3) } })),
    `${path}?query=${encodeURIComponent("TemporalScheduledById = 'nightly-reconcile'")}`,
  );
  const link = page.getByRole('link', { name: 'nightly-reconcile' });
  await expect(link).toHaveAttribute(
    'href',
    '/connections/local/namespaces/orders/schedules/nightly-reconcile',
  );
  await expect(
    page.getByText(
      /This query lists every run the schedule nightly-reconcile started\./,
    ),
  ).toBeVisible();
});

test('[executions] a clause on an attribute the namespace does not report is said under the box, with its name in the identifier face', async ({
  page,
}) => {
  const requests = await open(page, searchPages([orders(3)]));
  await typeQuery(page, "Imaginary = 'x' AND WorkflowType = 'order'", false);
  // Said as the box is read, before Enter, once the attribute list is known.
  const caption = page.getByText(/is not reported by this namespace/);
  await expect(caption).toContainText(
    'Imaginary is not reported by this namespace, so the server will refuse it or match nothing.',
  );
  const name = caption.locator('code', { hasText: 'Imaginary' });
  expect(
    await name.evaluate((node) => getComputedStyle(node).fontFamily),
  ).toMatch(/mono/i);
  // A reported attribute, in any case, is not warned about.
  await typeQuery(page, "workflowtype = 'order'", false);
  await expect(page.getByText(/is not reported by this namespace/)).toHaveCount(
    0,
  );
  // The prototype's sample-only caption does not exist.
  await expect(page.getByText('Example rows')).toHaveCount(0);
  expect(
    requests.requests.some(
      (request) => request.operation === 'archival.workflow-search',
    ),
  ).toBe(false);
});

test('[executions] the standalone segments list what exists, drop the workflow filter and say when the server does not enable them', async ({
  page,
}) => {
  const stub = await open(page, {
    ...searchPages([orders(3)]),
    ...standaloneHandlers(7, 'disabled'),
  });
  // The segment names its count, so choosing it by a label that holds the 7 proves it is shown.
  await chooseSegment(page, /Standalone activities\W+7/);
  const activities = page.getByRole('table', {
    name: 'Standalone activities',
  });
  await expect(activities).toContainText('send-receipt-1');
  await expect(activities).toContainText('SendReceipt');
  await expect(
    page.getByText('Showing 3 of 7 standalone activities'),
  ).toBeVisible();
  // Enabled, so the server-feature sentence is not on the page.
  await expect(page.getByText('separately enabled server feature')).toHaveCount(
    0,
  );
  // A Visibility query and its filters describe workflows, not standalone activities.
  await expect(
    page.getByRole('textbox', { name: 'Visibility query' }),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Add filter' })).toHaveCount(0);
  await chooseSegment(page, /Nexus operations/);
  // Not enabled, so the page says the feature is separate, in the prototype's own words, and that
  // nothing is listed because this server has not enabled it.
  await expect(
    page.getByText(
      'Standalone Nexus operations are a separately enabled server feature',
    ),
  ).toBeVisible();
  await expect(page.locator('[data-read-failure="DISABLED"]')).toContainText(
    'This server has not enabled them',
  );
  const asked = stub.requests.map((request) => request.operation);
  expect(asked).toContain('standalone-activity.count');
  expect(asked).toContain('standalone-activity.list');
  expect(asked).toContain('standalone-nexus.count');
  expect(asked).toContain('standalone-nexus.list');
  expect(asked).not.toContain('archival.workflow-search');
  expect(asked).not.toContain('workflow.signal-with-start');
  await chooseSegment(page, /Workflows/);
  await searchField(page);
});

test('[executions] a standalone segment with none says so as an empty list', async ({
  page,
}) => {
  await open(page, {
    ...searchPages([orders(3)]),
    ...standaloneHandlers(0, 0),
  });
  await chooseSegment(page, /Standalone activities/);
  await expect(
    page.getByRole('heading', { name: 'No standalone activities' }),
  ).toBeVisible();
  await chooseSegment(page, /Nexus operations/);
  await expect(
    page.getByRole('heading', { name: 'No standalone Nexus operations' }),
  ).toBeVisible();
});

test('[executions] selected rows dock a Start a batch link whose address carries exactly the selected workflow ids', async ({
  page,
}) => {
  const rows = [
    entry({ workflowId: 'orders/2026/11', run: 1 }),
    entry({ workflowId: '100% sure', run: 2 }),
    entry({ workflowId: 'bestellung-ünï', run: 3 }),
    entry({ workflowId: 'order-4', run: 4 }),
  ];
  await open(page, searchPages([rows]));
  await expect(rowCount(page)).toHaveCount(4);
  await expect(page.getByRole('group', { name: 'Selected runs' })).toHaveCount(
    0,
  );
  await page.getByRole('checkbox', { name: 'Select orders/2026/11' }).check();
  await page.getByRole('checkbox', { name: 'Select 100% sure' }).check();
  await page.getByRole('checkbox', { name: 'Select bestellung-ünï' }).check();
  const bar = page.getByRole('group', { name: 'Selected runs' });
  await expect(bar).toContainText('3 selected');
  const link = bar.getByRole('link', { name: 'Start a batch on 3' });
  const href = (await link.getAttribute('href')) ?? '';
  const url = new URL(href, 'http://localhost');
  expect(url.pathname).toBe('/connections/local/namespaces/orders/batches');
  expect(url.searchParams.getAll('workflowId')).toEqual([
    'orders/2026/11',
    '100% sure',
    'bestellung-ünï',
  ]);
  // The batch form arrives knowing where it came from and how many runs were selected.
  expect(url.searchParams.get('from')).toBe('executions');
  expect(url.searchParams.get('count')).toBe('3');
  await bar.getByRole('button', { name: 'Clear selection' }).click();
  await expect(page.getByRole('group', { name: 'Selected runs' })).toHaveCount(
    0,
  );
});

test('[executions] select-all selects every row shown, from the header checkbox on a wide screen and from the More menu on a phone, and clears them again', async ({
  page,
}) => {
  await open(page, searchPages([orders(4)]));
  await expect(rowCount(page)).toHaveCount(4);
  const bar = page.getByRole('group', { name: 'Selected runs' });
  const phone = (page.viewportSize()?.width ?? 1280) < 640;
  if (phone) {
    // Stacked cards have no header row to hold the box, so the menu does, and takes no height above
    // the rows.
    await expect(
      page.getByRole('checkbox', { name: /^Select all/ }),
    ).toHaveCount(0);
    const toggle = async () => {
      await page.getByRole('button', { name: 'More' }).click();
      await page
        .getByRole('menuitemcheckbox', { name: 'Select all runs shown' })
        .click();
      await page.keyboard.press('Escape');
    };
    await toggle();
    await expect(bar).toContainText('4 selected');
    await page.getByRole('checkbox', { name: 'Select order-2' }).uncheck();
    await expect(bar).toContainText('3 selected');
    await toggle();
    await expect(bar).toContainText('4 selected');
    await toggle();
    await expect(bar).toHaveCount(0);
    return;
  }
  const all = page.getByRole('checkbox', { name: /^Select all/ });
  await expect(all).toHaveCount(1);
  await all.check();
  await expect(bar).toContainText('4 selected');
  await page.getByRole('checkbox', { name: 'Select order-2' }).uncheck();
  await expect(bar).toContainText('3 selected');
  await expect(all).toHaveJSProperty('indeterminate', true);
  await all.check();
  await expect(bar).toContainText('4 selected');
  await all.uncheck();
  await expect(bar).toHaveCount(0);
});

const bulk = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    entry({ workflowId: `order-${index + 1}`, run: index + 1 }),
  );

test('[executions] exact-Run details cover at most 20 rows and count observed, forbidden, missing, other and skipped rows', async ({
  page,
}) => {
  const rows = bulk(30);
  const failures = new Map<number, 'FORBIDDEN' | 'NOT_FOUND' | 'UNAVAILABLE'>([
    [2, 'FORBIDDEN'],
    [5, 'NOT_FOUND'],
    [7, 'UNAVAILABLE'],
    [11, 'FORBIDDEN'],
  ]);
  const store = viewStore(
    [savedView('everything', "ExecutionStatus = 'Running'")],
    {
      rows: () => rows,
      enriched: (all, call) =>
        (call.enrichment === undefined
          ? []
          : all.slice(0, Math.min(20, call.enrichment.max))
        ).map((row, index) =>
          failures.has(index)
            ? {
                state: 'unavailable',
                execution: (row as ReturnType<typeof entry>).execution,
                code: failures.get(index),
              }
            : {
                state: 'observed',
                execution: (row as ReturnType<typeof entry>).execution,
                description: {
                  execution: (row as ReturnType<typeof entry>).execution,
                  status: 'running',
                  statusCode: 1,
                  workflowType: 'order',
                  startTime: {
                    seconds: String(Math.floor(asOf / 1000) - 600),
                    nanos: 0,
                  },
                  versioningOverride: { type: 'none' as const },
                },
              },
        ),
    },
  );
  await open(
    page,
    { ...searchPages([orders(5)]), ...store.handlers },
    `${path}?view=everything`,
  );
  await expect(rowCount(page)).toHaveCount(30);
  await expect(
    page.getByRole('columnheader', { name: 'Exact-Run details' }),
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'More' }).click();
  await page
    .getByRole('menuitemcheckbox', { name: 'Add exact-Run details' })
    .click();
  await expect(page).toHaveURL(/enrich=on/);
  await expect(
    page.getByRole('columnheader', { name: 'Exact-Run details' }),
  ).toBeVisible();
  await expect(page.getByText('Exact-Run details: 16 described')).toContainText(
    'Exact-Run details: 16 described, 2 not authorized, 1 not found, 1 unavailable, 10 not requested.',
  );
  expect(store.calls.run.at(-1)?.enrichment).toEqual({ max: 20 });
  await expect(table(page).getByText('Not requested')).toHaveCount(10);
  await expect(table(page).getByText('Not authorized')).toHaveCount(2);
  await expect(table(page).getByText('Not found')).toHaveCount(1);
  // A row that is not authorized is still a row of the view.
  await expect(rowCount(page)).toHaveCount(30);
});

test('[executions] exact-Run details are off until a view is chosen, and the item says why', async ({
  page,
}) => {
  await open(page, { ...searchPages([orders(5)]), ...viewStore().handlers });
  await page.getByRole('button', { name: 'More' }).click();
  const item = page.getByRole('menuitemcheckbox', {
    name: 'Add exact-Run details',
  });
  await expect(item).toBeDisabled();
  await expect(item).toContainText('Choose a view first.');
  // The old enrichment switch and its paragraph are not on the page.
  await expect(page.getByRole('switch')).toHaveCount(0);
});

test('[executions] a host with no views directory says so in the menus: a plain sentence, then the flag as a small monospace suffix, and no Callout', async ({
  page,
}) => {
  await installGatewayStub(
    page,
    baseHandlers({
      ...searchPages([orders(3)]),
      'connection.capabilities': (input) => ({
        data: {
          observedAt: Date.now(),
          checks: (input as { checks: { operation: string }[] }).checks.map(
            ({ operation }) => ({
              operation,
              installation: 'host-configuration-required' as const,
              authorization: 'not-applicable' as const,
            }),
          ),
        },
      }),
    }),
  );
  await visit(page, path);
  await expect(rowCount(page)).toHaveCount(3);
  await page.getByRole('button', { name: 'Views' }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toContainText('Views are not available');
  const flag = menu.locator('code', { hasText: '--views-directory PATH' });
  await expect(flag).toBeVisible();
  expect(
    await flag.evaluate((node) => getComputedStyle(node).fontFamily),
  ).toMatch(/mono/i);
  // The flag is read whole: it sits on one line.
  const box = await flag.boundingBox();
  expect(box?.height ?? 99).toBeLessThan(24);
  await expect(
    page.getByText('Saved views are not configured here'),
  ).toHaveCount(0);
  await page.keyboard.press('Escape');
  // The More menu holds its items with the reason, and the page works as usual.
  await page.getByRole('button', { name: 'More' }).click();
  await expect(
    page.getByRole('menuitem', { name: /Export views/ }),
  ).toBeDisabled();
  await expect(
    page.getByRole('menuitem', { name: /Import views/ }),
  ).toBeDisabled();
  await expect(page.getByRole('menu')).toContainText(
    'Views are not available on this host.',
  );
  await expect(page.getByRole('switch')).toHaveCount(0);
});

void namespace;

// A page that is still reading shows placeholders in the shape of what is coming, never a line that
// says it is reading, and the heading and the filters above it do not move when the rows arrive.
test('[executions] while the runs are read it shows a table-shaped placeholder and nothing above the rows moves', async ({
  page,
}) => {
  const release = hold();
  const answer = searchPages([orders(25)])['workflow.search'];
  if (answer === undefined) throw new Error('No workflow.search handler');
  await installGatewayStub(
    page,
    baseHandlers({
      'workflow.search': async (input) => {
        await release.released;
        return answer(input);
      },
    }),
  );
  await visit(page, path);
  const gate = page.locator('[data-state-gate="loading"]').first();
  await expect(gate).toContainText('Loading workflow runs');
  await expect(
    page.getByRole('table', { name: 'Loading workflow runs' }),
  ).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Loading workflow runs' })
      .getByRole('columnheader', { name: /./ }),
  ).toHaveText(['Workflow ID', 'Run', 'Type', 'Status', 'Duration']);
  // A page of rows is 25, so the placeholder holds 25 rows, a selection column and the pager line.
  await expect(
    page
      .getByRole('table', { name: 'Loading workflow runs' })
      .locator('tbody tr'),
  ).toHaveCount(25);
  await expect(page.getByText(/^Reading /)).toHaveCount(0);
  // The header counts a list that was read, so while it loads it holds a placeholder and says no
  // number.
  await expect(
    page.getByRole('status').filter({ hasText: /\d+ runs?/ }),
  ).toHaveCount(0);
  // No count shows while the list is read: every kind holds a placeholder where its count goes, so
  // none of them appears and moves the others.
  const workflows = page.getByRole('radio', { name: /Workflows/ });
  await expect(workflows).toBeVisible();
  await expect(workflows).not.toContainText(/\d/);
  await expect(workflows).toHaveAccessibleName(/loading/);
  const top = (selector: string) =>
    page.evaluate(
      (value) => document.querySelector(value)?.getBoundingClientRect().top,
      selector,
    );
  const before = {
    heading: await top('h1'),
    gate: await top('[data-state-gate]'),
    filters: await top('[aria-label="Execution filters"]'),
    query: await top('#visibility-query'),
  };
  const edges = async () => {
    const found: Record<string, number> = {};
    for (const name of ['Workflow ID', 'Duration']) {
      const box = await page
        .getByRole('columnheader', { name, exact: true })
        .boundingBox();
      found[name] =
        box === null ? -1 : box.x + (name === 'Duration' ? box.width : 0);
    }
    return found;
  };
  const columnsBefore = await edges();
  release.release();
  await expect(rowCount(page)).toHaveCount(25);
  // The columns keep their place when the rows arrive: the selection column is reserved and the
  // duration sits at the end, as it does once loaded.
  const columnsAfter = await edges();
  expect(
    Math.abs(columnsAfter['Workflow ID']! - columnsBefore['Workflow ID']!),
  ).toBeLessThan(2);
  expect(
    Math.abs(columnsAfter['Duration']! - columnsBefore['Duration']!),
  ).toBeLessThan(2);
  expect(await top('h1')).toBe(before.heading);
  expect(await top('[aria-label="Execution filters"]')).toBe(before.filters);
  expect(await top('#visibility-query')).toBe(before.query);
  // Read, the header says how many runs there are and the same kind carries the count it did not have.
  await expect(
    page.getByRole('status').filter({ hasText: /\d+ runs?/ }),
  ).toBeVisible();
  await expect(workflows).toContainText(/\d/);
});

// Data arriving never moves what is on screen: on a full page that has more to load, the placeholder's
// first row, its table and the pager line sit where the loaded ones do, within half a pixel, at every
// wide width (1280 and 1024) and on a phone (390), where the stacked rows' last hairline is the 1px.
for (const width of [1280, 1024, 390]) {
  test(`[executions] the loading placeholder's first row, table and pager sit where the loaded ones do at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 });
    const release = hold();
    const answer = searchPages([orders(25), orders(25, 26)])['workflow.search'];
    if (answer === undefined) throw new Error('No workflow.search handler');
    await installGatewayStub(
      page,
      baseHandlers({
        'workflow.search': async (input) => {
          await release.released;
          return answer(input);
        },
      }),
    );
    await visit(page, path);
    await expect(
      page.getByRole('table', { name: 'Loading workflow runs' }),
    ).toBeVisible();
    const measure = (pager: string) =>
      page.evaluate((pager) => {
        const top = (selector: string) =>
          document.querySelector(selector)?.getBoundingClientRect().top ?? NaN;
        const table = document.querySelector('table');
        return {
          firstRow: top('table tbody tr:first-child'),
          table: table?.getBoundingClientRect().height ?? NaN,
          pager: top(pager),
        };
      }, pager);
    const placeholder = await measure('[data-state-gate="loading"] .footer');
    release.release();
    await expect(rowCount(page)).toHaveCount(25);
    await expect(page.locator('.cinder-load-more')).toBeVisible();
    const loaded = await measure('.cinder-load-more');
    expect(
      Math.abs(placeholder.firstRow - loaded.firstRow),
      `first row top, ${width}px`,
    ).toBeLessThanOrEqual(0.5);
    expect(
      Math.abs(placeholder.table - loaded.table),
      `table height, ${width}px`,
    ).toBeLessThanOrEqual(0.5);
    expect(
      Math.abs(placeholder.pager - loaded.pager),
      `pager top, ${width}px`,
    ).toBeLessThanOrEqual(0.5);
  });
}

test('[executions] a failed read carries no count in the headline', async ({
  page,
}) => {
  await open(
    page,
    searchBy(() => ({
      error: {
        code: 'UNAVAILABLE',
        message: 'Temporal is down',
        retry: 'safe-to-retry',
        outcome: 'not-dispatched',
      },
    })),
  );
  await expect(page.locator('[data-read-failure="UNAVAILABLE"]')).toBeVisible();
  await expect(page.getByText(/ runs?( match)?$/)).toHaveCount(0);
  await expect(
    page.getByRole('status').filter({ hasText: /\d+ runs?/ }),
  ).toHaveCount(0);
});

test('[executions] a namespace with no runs is an empty state in the content column that carries the one Start action', async ({
  page,
}) => {
  await open(
    page,
    searchBy(() => ({ data: { entries: [] } })),
  );
  const state = page.locator('[data-state-gate="empty"] .cinder-empty-state');
  await expect(
    state.getByRole('heading', { level: 2, name: 'No executions yet' }),
  ).toBeVisible();
  // The page header gives its Start action to the empty state, so the region has one primary.
  await expect(
    page.getByRole('button', { name: 'Start workflow' }),
  ).toHaveCount(1);
  const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
  const box = await state.boundingBox();
  expect(box?.x).toBeCloseTo(heading?.x ?? -1, 0);
  await state.getByRole('button', { name: 'Start workflow' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
});

test('[executions] a read that fails says what happened in a sentence with its code after it, and a callout shares the heading edges', async ({
  page,
}) => {
  await open(
    page,
    searchBy(() => ({
      error: {
        code: 'UNAVAILABLE',
        message: 'Temporal is down',
        retry: 'safe-to-retry',
        outcome: 'not-dispatched',
      },
    })),
  );
  const failure = page.locator('[data-read-failure="UNAVAILABLE"]');
  await expect(failure).toContainText('Temporal is down.');
  const code = failure.locator('code[data-error-code="UNAVAILABLE"]');
  await expect(code).toHaveText('UNAVAILABLE');
  expect(
    await code.evaluate((node) => getComputedStyle(node).fontFamily),
  ).toMatch(/mono/i);
  const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
  const callout = await failure.locator('.cinder-callout').boundingBox();
  const main = await page.locator('main').boundingBox();
  expect(callout?.x).toBeCloseTo(heading?.x ?? -1, 0);
  expect((callout?.x ?? 0) + (callout?.width ?? 0)).toBeCloseTo(
    (main?.x ?? 0) + (main?.width ?? 0),
    0,
  );
});

test('[executions] every column of a row sits inside the content column, on a phone as on a wide screen', async ({
  page,
}) => {
  await open(page, searchPages([orders(3)]));
  await expect(rowCount(page)).toHaveCount(3);
  const clipped = await page.evaluate(() => {
    const edge = document.querySelector('main')?.getBoundingClientRect();
    const cells = document.querySelectorAll('main tbody tr:first-child > *');
    return {
      count: cells.length,
      outside: [...cells].filter((cell) => {
        const box = cell.getBoundingClientRect();
        return (
          edge !== undefined &&
          (box.right > edge.right + 1 || box.left < edge.left - 1)
        );
      }).length,
    };
  });
  expect(clipped.count).toBeGreaterThan(0);
  expect(clipped.outside).toBe(0);
});

test.describe('on a phone', () => {
  test.use({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });

  test('[executions] the kinds are one switcher named "Show" on a phone, the owner-approved wording for the control the prototype called "Status"', async ({
    page,
  }) => {
    await open(page, searchPages([orders(3)]));
    // The redesign keeps the three kinds on one row at every width, so the phone's folded select,
    // and its "Show: Workflows" label, is the switcher's own name now.
    const kinds = page.getByRole('radiogroup', { name: 'Show' });
    await expect(kinds).toBeVisible();
    await expect(kinds.getByRole('radio')).toHaveCount(3);
    await expect(page.getByRole('combobox', { name: 'Show' })).toHaveCount(0);
    await expect(page.getByRole('combobox', { name: 'Status' })).toHaveCount(0);
  });
});

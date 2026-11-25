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
import { visit } from '../../support/navigation.ts';
import {
  chooseSegment,
  expectQuery,
  open,
  rowCount,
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
    page.getByText('invalid query: unable to find SearchAttribute "Nope"'),
  ).toBeVisible();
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
  await page.getByRole('button', { name: 'Clear the filter' }).click();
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

test('[executions] a clause on an attribute the namespace does not report shows the typed filter warning', async ({
  page,
}) => {
  const requests = await open(page, searchPages([orders(3)]));
  await typeQuery(page, "Imaginary = 'x' AND WorkflowType = 'order'", false);
  await expect(
    page.getByText('Search Attribute not reported by this namespace'),
  ).toBeVisible();
  await expect(
    page.getByRole('complementary', {
      name: 'Search Attribute not reported by this namespace',
    }),
  ).toContainText(
    'The query names Imaginary, which is not in the Search Attributes this namespace reports',
  );
  // A reported attribute, in any case, is not warned about.
  await typeQuery(page, "workflowtype = 'order'", false);
  await expect(
    page.getByText('Search Attribute not reported by this namespace'),
  ).toHaveCount(0);
  // The prototype's sample-only caption does not exist.
  await expect(page.getByText('Example rows')).toHaveCount(0);
  expect(
    requests.requests.some(
      (request) => request.operation === 'archival.workflow-search',
    ),
  ).toBe(false);
});

test('[executions] the standalone segments show their counts and say when the server does not enable them', async ({
  page,
}) => {
  const stub = await open(page, {
    ...searchPages([orders(3)]),
    ...standaloneHandlers(7, 'disabled'),
  });
  // The segment names its count, so choosing it by a label that holds the 7 proves it is shown.
  await chooseSegment(page, /Standalone activities\W+7/);
  await expect(
    page.getByText('7 standalone activities exist in this namespace.'),
  ).toBeVisible();
  await expect(page.getByText('separately enabled server feature')).toHaveCount(
    0,
  );
  await chooseSegment(page, /Nexus operations/);
  await expect(
    page.getByText(
      'Standalone Nexus operations are a separately enabled server feature. This server does not enable it.',
    ),
  ).toBeVisible();
  const asked = stub.requests.map((request) => request.operation);
  expect(asked).toContain('standalone-activity.count');
  expect(asked).toContain('standalone-nexus.count');
  expect(asked).not.toContain('archival.workflow-search');
  expect(asked).not.toContain('workflow.signal-with-start');
});

test('[executions] a standalone segment with none says so, and enabled features do not show the not-enabled copy', async ({
  page,
}) => {
  await open(page, {
    ...searchPages([orders(3)]),
    ...standaloneHandlers(0, 0),
  });
  await chooseSegment(page, /Standalone activities/);
  await expect(
    page.getByText('No standalone activities exist in this namespace yet.'),
  ).toBeVisible();
  await chooseSegment(page, /Nexus operations/);
  await expect(
    page.getByText(
      'No standalone Nexus operations exist in this namespace yet.',
    ),
  ).toBeVisible();
  await expect(page.getByText('separately enabled server feature')).toHaveCount(
    0,
  );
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
  await bar.getByRole('button', { name: 'Clear selection' }).click();
  await expect(page.getByRole('group', { name: 'Selected runs' })).toHaveCount(
    0,
  );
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
  await page
    .getByRole('switch', { name: 'Add exact-Run details to each page of rows' })
    .click();
  await expect(page).toHaveURL(/enrich=on/);
  await expect(
    page.getByRole('columnheader', { name: 'Exact-Run details' }),
  ).toBeVisible();
  await expect(
    page.getByText('Exact-Run details cover the first 20 rows'),
  ).toContainText(
    'Exact-Run details cover the first 20 rows of each page of 25: 16 described, 2 not authorized, 1 not found, 1 unavailable, 10 not requested.',
  );
  expect(store.calls.run.at(-1)?.enrichment).toEqual({ max: 20 });
  await expect(table(page).getByText('Not requested')).toHaveCount(10);
  await expect(table(page).getByText('Not authorized')).toHaveCount(2);
  await expect(table(page).getByText('Not found')).toHaveCount(1);
  // A row that is not authorized is still a row of the view.
  await expect(rowCount(page)).toHaveCount(30);
});

test('[executions] the enrichment toggle is off until a view is chosen', async ({
  page,
}) => {
  await open(page, { ...searchPages([orders(5)]), ...viewStore().handlers });
  await expect(
    page.getByRole('switch', {
      name: 'Add exact-Run details to each page of rows',
    }),
  ).toBeDisabled();
});

test('[executions] a host with no views directory shows the Callout naming --views-directory PATH and no example Toggle', async ({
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
  await expect(
    page.getByText('Saved views are not configured here'),
  ).toBeVisible();
  await expect(page.getByText('--views-directory PATH')).toBeVisible();
  await expect(page.getByRole('switch')).toHaveCount(0);
  await expect(
    page.getByText('Example: the host has a views directory'),
  ).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save as view' })).toHaveCount(
    0,
  );
  // The filter works as usual.
  await expect(rowCount(page)).toHaveCount(3);
});

void namespace;

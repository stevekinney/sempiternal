import { expect, test, type Page } from '@playwright/test';
import {
  accepted,
  clusterHandlers,
  listing,
  notReplicating,
  planHandlers,
  replicating,
  serverInformation,
  thisCluster,
} from '../../fixtures/clusters/clusters.ts';
import {
  capabilityHandler,
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

const path = '/connections/local/clusters';

async function open(page: Page, handlers: StubHandlers) {
  const stub = await installGatewayStub(page, {
    ...namespaceListHandler(['default']),
    ...handlers,
  });
  await visit(page, path);
  return stub;
}

const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);
const table = (page: Page) => page.getByRole('table', { name: 'Clusters' });

test('[clusters] lists the clusters that cluster.list returns', async ({
  page,
}) => {
  const { requests } = await open(page, clusterHandlers());
  await expect(
    page.getByRole('heading', { level: 1, name: 'Clusters' }),
  ).toBeVisible();
  await expect(
    table(page).getByRole('rowheader', { name: 'standby-west' }),
  ).toBeVisible();
  await expect(
    table(page).getByRole('rowheader', { name: 'standby-east' }),
  ).toBeVisible();
  await expect(table(page).getByText('This cluster')).toBeVisible();
  expect(operations(requests, 'cluster.list')).toHaveLength(1);
});

test('[clusters] the row for this server has no actions', async ({ page }) => {
  await open(page, clusterHandlers());
  const row = table(page).getByRole('row').filter({ hasText: 'This cluster' });
  await expect(row.getByText('This server', { exact: true })).toBeVisible();
  await expect(row.getByRole('button', { name: /removing/ })).toHaveCount(0);
  await expect(
    page.getByRole('button', { name: 'Review removing standby-west' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Review removing standby-east' }),
  ).toBeVisible();
});

test('[clusters] a peer that is connected but not replicating shows the Not replicating warning', async ({
  page,
}) => {
  await open(page, clusterHandlers());
  const row = table(page).getByRole('row').filter({ hasText: 'standby-west' });
  await expect(row.getByText('Connected')).toBeVisible();
  await expect(row.getByText('Not replicating')).toBeVisible();
  const replicatingRow = table(page)
    .getByRole('row')
    .filter({ hasText: 'standby-east' });
  await expect(
    replicatingRow.getByText('Replicating', { exact: true }),
  ).toBeVisible();
});

test('[clusters] a server whose cluster cursor repeats, which the gateway reports as an invalid response, keeps the first page and offers no retry loop', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...clusterHandlers(),
    'cluster.list': (input) =>
      (input as { cursor?: string }).cursor === undefined
        ? { data: listing([thisCluster, notReplicating], 'same') }
        : {
            error: {
              code: 'INVALID_RESPONSE',
              message:
                'Temporal returned a cluster cursor that did not advance.',
              retry: 'do-not-retry',
              outcome: 'rejected',
            },
          },
  });
  await expect(
    page.getByText('The cluster list stopped partway'),
  ).toBeVisible();
  await expect(
    page.getByText('INVALID_RESPONSE', { exact: false }).first(),
  ).toBeVisible();
  await expect(
    table(page).getByRole('rowheader', { name: 'standby-west' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: /read again|try again|retry/i }),
  ).toHaveCount(0);
  expect(
    operations(requests, 'cluster.list').map((request) => request.input),
  ).toEqual([{}, { cursor: 'same' }]);
});

test('[clusters] removing a peer goes through a reviewed plan whose apply sends the reviewed digest', async ({
  page,
}) => {
  let removed = false;
  const { requests } = await open(page, {
    ...clusterHandlers(),
    'cluster.list': () => ({
      data: listing(
        removed
          ? [thisCluster, replicating]
          : [thisCluster, notReplicating, replicating],
      ),
    }),
    ...planHandlers(() => {
      removed = true;
      return accepted();
    }),
  });
  await page
    .getByRole('button', { name: 'Review removing standby-west' })
    .click();
  await page
    .getByRole('button', { name: 'Apply plan: Remove cluster' })
    .click();
  expect(operations(requests, 'plan.apply')).toHaveLength(0);
  await page.getByRole('button', { name: /press again/i }).click();
  await expect(
    page.getByText("Temporal's list no longer shows standby-west."),
  ).toBeVisible();
  expect(operations(requests, 'plan.prepare')[0]?.input).toEqual({
    request: {
      operation: 'cluster.remove',
      input: { clusterName: 'standby-west' },
    },
  });
  const sent = operations(requests, 'plan.apply')[0]?.input as {
    confirm: string;
    plan: { digest: string };
  };
  expect(sent.confirm).toBe(sent.plan.digest);
  await expect(
    table(page).getByRole('rowheader', { name: 'standby-west' }),
  ).toHaveCount(0);
});

test('[clusters] the review offers the direct command where the host allows it, and sends it with no plan', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...clusterHandlers(),
    ...planHandlers(() => accepted()),
    'cluster.remove': () => ({
      data: { outcome: 'accepted', observation: {} },
    }),
  });
  await page
    .getByRole('button', { name: 'Review removing standby-west' })
    .click();
  await expect(
    page.getByText('This host also runs cluster.remove directly', {
      exact: false,
    }),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Run it directly' }).click();
  await page
    .getByRole('button', { name: /press again to run it directly/i })
    .click();
  await expect(page.getByText('Sent without a review')).toBeVisible();
  expect(operations(requests, 'cluster.remove')[0]?.input).toEqual({
    clusterName: 'standby-west',
  });
  expect(operations(requests, 'plan.apply')).toHaveLength(0);
});

test('[clusters] a plan-only host offers no direct command and says so', async ({
  page,
}) => {
  await open(page, {
    ...clusterHandlers(),
    'connection.capabilities': capabilityHandler('review-plan-required'),
    ...planHandlers(() => accepted()),
  });
  await page
    .getByRole('button', { name: 'Review removing standby-west' })
    .click();
  await expect(
    page.getByText('cluster.remove is plan-only on this host'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Run it directly' }),
  ).toHaveCount(0);
});

test('[clusters] until this server answers, no peer offers an action', async ({
  page,
}) => {
  await open(page, {
    ...clusterHandlers(),
    'server.cluster-info': () => ({
      error: {
        code: 'UNAVAILABLE',
        message: 'Temporal is down.',
        retry: 'safe-to-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await expect(
    page.getByText('Which cluster is this server is not known'),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /removing/ })).toHaveCount(0);
});

test('[clusters] this server is the cluster whose id server.cluster-info reports, not the first row', async ({
  page,
}) => {
  await open(page, {
    ...clusterHandlers(),
    'server.cluster-info': () => ({ data: serverInformation('id-west') }),
  });
  const row = table(page).getByRole('row').filter({ hasText: 'This cluster' });
  await expect(row).toContainText('standby-west');
  await expect(
    page.getByRole('button', { name: 'Review removing active' }),
  ).toBeVisible();
});

test('[clusters] a refused list renders the not-authorized reason', async ({
  page,
}) => {
  await open(page, {
    ...clusterHandlers(),
    'cluster.list': () => ({
      error: {
        code: 'FORBIDDEN',
        message: 'No access.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await expect(
    page.getByText('You are not allowed to do this here'),
  ).toBeVisible();
});

test('[clusters] no Connect cluster control exists and cluster.connect is not requested', async ({
  page,
}) => {
  const { requests } = await open(page, clusterHandlers());
  await expect(table(page)).toBeVisible();
  await expect(
    page.getByRole('button', { name: /connect cluster/i }),
  ).toHaveCount(0);
  await expect(
    page.getByRole('link', { name: /connect cluster/i }),
  ).toHaveCount(0);
  expect(operations(requests, 'cluster.connect')).toHaveLength(0);
});

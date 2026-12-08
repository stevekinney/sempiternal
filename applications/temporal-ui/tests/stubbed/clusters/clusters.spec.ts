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
import { freezeTimers, thawTimers } from '../../support/two-press.ts';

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
const table = (page: Page) =>
  page.getByRole('table', { name: 'Clusters', exact: true });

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
    page.getByRole('button', { name: 'Review removal of standby-west' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Review removal of standby-east' }),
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
    .getByRole('button', { name: 'Review removal of standby-west' })
    .click();
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Apply plan: Remove cluster' })
    .click();
  expect(operations(requests, 'plan.apply')).toHaveLength(0);
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
  await expect(
    page.getByText('standby-west is no longer listed'),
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
  // The row under review stays where it was, marked as no longer listed, so its review does not
  // move (and is not mounted again to prepare a second plan for a peer that is gone).
  await expect(
    table(page).getByRole('rowheader', { name: 'standby-west' }),
  ).toHaveCount(1);
  await expect(
    table(page).getByText('No longer listed', { exact: true }),
  ).toBeVisible();
  expect(operations(requests, 'plan.prepare')).toHaveLength(1);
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
    .getByRole('button', { name: 'Review removal of standby-west' })
    .click();
  await expect(
    page.getByRole('button', { name: 'Remove cluster without plan' }),
  ).toBeVisible();
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Remove cluster without plan' })
    .click();
  await page.getByRole('button', { name: 'Confirm without plan' }).click();
  await thawTimers(page);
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
    .getByRole('button', { name: 'Review removal of standby-west' })
    .click();
  await expect(page.getByText('Plan-only on this host')).toBeVisible();
  await expect(
    page.locator('.cinder-callout code', { hasText: 'cluster.remove' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /without plan$/ })).toHaveCount(
    0,
  );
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
    page.getByText('This server has not said which cluster it is'),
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
    page.getByRole('button', { name: 'Review removal of active' }),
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
    page.getByText('Your account cannot run this action'),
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

// The row buttons take the same shape on Namespaces, Nexus endpoints and Clusters: a labelled
// Actions row below the other values on a phone, and a short label the Actions column never cuts.
test('[clusters] on a phone each row button sits in a labelled Actions row that nothing covers', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, clusterHandlers());
  const table = page.getByRole('table', { name: 'Clusters', exact: true });
  const buttons = table.getByRole('button', { name: /^Review removal of/ });
  await expect(buttons.first()).toBeVisible();
  for (const button of await buttons.all()) {
    const cell = button.locator('xpath=ancestor::td[1]');
    await expect(cell).toHaveAttribute('data-cinder-stack-label', 'Actions');
    await expect(cell).not.toHaveAttribute('data-cinder-controls', /.*/);
    await button.scrollIntoViewIfNeeded();
    const uncovered = await button.evaluate((element) => {
      const box = element.getBoundingClientRect();
      const hit = document.elementFromPoint(
        box.x + box.width / 2,
        box.y + box.height / 2,
      );
      return hit !== null && element.contains(hit);
    });
    expect(uncovered).toBe(true);
  }
});

test('[clusters] no row button label is cut at 1280 px', async ({ page }) => {
  await open(page, clusterHandlers());
  const table = page.getByRole('table', { name: 'Clusters', exact: true });
  const buttons = table.getByRole('button', { name: /^Review removal of/ });
  await expect(buttons.first()).toBeVisible();
  for (const button of await buttons.all()) {
    await expect(button).toHaveText('Review removal');
    const cut = await button.evaluate((element) => {
      const room = element.closest('td')?.getBoundingClientRect();
      const box = element.getBoundingClientRect();
      return (
        [element, ...element.querySelectorAll('*')].some(
          (node) => node.scrollWidth > node.clientWidth + 1,
        ) ||
        (room !== undefined && box.right > room.right + 1)
      );
    });
    expect(cut).toBe(false);
  }
});

test('[clusters] the removal review names the cluster in its title, and lists its state, lifetime and digest without repeating the title', async ({
  page,
}) => {
  await open(page, {
    ...clusterHandlers(),
    ...planHandlers(() => accepted()),
  });
  await page
    .getByRole('button', { name: 'Review removal of standby-west' })
    .click();
  const review = page.locator('[data-plan-review]');
  const title = review.getByRole('heading', { level: 2 });
  await expect(title).toHaveText('Remove cluster standby-west');
  await expect(title.locator('code')).toHaveText('standby-west');
  // One exact target is the title, so there is no Acts on row and no Resource row repeating it.
  const terms = await review.locator('dt').allTextContents();
  expect(terms.map((term) => term.trim().replace(/\s+/g, ' '))).toEqual([
    'State',
    'Prepared',
    'Digest Copy the plan digest',
  ]);
});

test('[clusters] the address column is named Address so its stacked label stays on one line', async ({
  page,
}) => {
  await open(page, clusterHandlers());
  await expect(
    table(page).getByRole('columnheader', { name: 'Address' }),
  ).toBeVisible();
  // The label a stacked row prints is the column's own name, so the short name is the fix.
  const labels = await table(page)
    .locator('td[data-cinder-stack-label]')
    .evaluateAll((cells) =>
      cells.map((cell) => cell.getAttribute('data-cinder-stack-label')),
    );
  if (labels.length > 0) expect(labels).toContain('Address');
});

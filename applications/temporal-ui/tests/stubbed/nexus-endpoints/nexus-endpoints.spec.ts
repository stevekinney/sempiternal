import { expect, test, type Page } from '@playwright/test';
import {
  accepted,
  awkwardEndpoint,
  endpointHandlers,
  externalEndpoint,
  listing,
  planHandlers,
  workerEndpoint,
} from '../../fixtures/nexus-endpoints/endpoints.ts';
import {
  capabilityHandler,
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { queueHandlers } from '../../fixtures/task-queue/task-queue.ts';
import { visit } from '../../support/navigation.ts';
import { attentionStub, calmState } from '../../fixtures/attention/stubs.ts';
import { freezeTimers, thawTimers } from '../../support/two-press.ts';

const list = '/connections/local/nexus-endpoints';
const shellHandlers = namespaceListHandler(['default', 'payments']);

async function open(page: Page, handlers: StubHandlers, path = list) {
  const stub = await installGatewayStub(page, {
    ...shellHandlers,
    ...handlers,
  });
  await visit(page, path);
  return stub;
}

const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);

test('[nexus-endpoints] lists the endpoints that nexus-endpoint.list returns', async ({
  page,
}) => {
  const { requests } = await open(page, endpointHandlers());
  await expect(
    page.getByRole('heading', { level: 1, name: 'Nexus endpoints' }),
  ).toBeVisible();
  const table = page.getByRole('table', {
    name: 'Nexus endpoints',
    exact: true,
  });
  await expect(
    table.getByRole('rowheader', { name: /^(Endpoint )?payments/ }),
  ).toBeVisible();
  await expect(
    table.getByRole('rowheader', { name: /^(Endpoint )?notifications/ }),
  ).toBeVisible();
  await expect(table.getByText('Charges and refunds')).toBeVisible();
  expect(operations(requests, 'nexus-endpoint.list')).toHaveLength(1);
});

test('[nexus-endpoints] a worker target and an external target each render their own facts', async ({
  page,
}) => {
  await open(page, endpointHandlers());
  const table = page.getByRole('table', {
    name: 'Nexus endpoints',
    exact: true,
  });
  await expect(table.getByText('A worker')).toBeVisible();
  await expect(table.getByText('An external service')).toBeVisible();
  await expect(table.getByText('payments-nexus')).toBeVisible();
  await expect(
    table.getByRole('row').filter({ hasText: 'notifications' }),
  ).toContainText('https://notify.internal/nexus');
  await expect(
    table.getByRole('button', {
      name: 'Copy endpoint URL https://notify.internal/nexus',
    }),
  ).toBeVisible();
});

test('[nexus-endpoints] the namespace and task queue of a worker target link to the Attention page and to the task queue page', async ({
  page,
}) => {
  await open(page, {
    ...attentionStub(calmState()),
    ...endpointHandlers(),
    ...queueHandlers(),
  });
  await page.getByRole('link', { name: 'payments-nexus' }).click();
  await expect(
    page.locator('[data-task-queue="payments-nexus"]'),
  ).toHaveAttribute('data-task-type', 'nexus');
  await page.goBack();
  await expect(
    page.getByRole('table', { name: 'Nexus endpoints', exact: true }),
  ).toBeVisible();
  await page
    .getByRole('table', { name: 'Nexus endpoints', exact: true })
    .getByRole('link', { name: 'payments', exact: true })
    .last()
    .click();
  // The calm Attention page, which the stub answers, offers the way on to every execution.
  await expect(
    page.getByRole('link', { name: 'See every execution' }),
  ).toBeVisible();
});

test('[nexus-endpoints] the detail route reads nexus-endpoint.describe with the endpointId parameter', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    endpointHandlers(),
    `${list}/endpoint-payments`,
  );
  await expect(
    page.getByRole('heading', { name: 'Endpoint payments' }),
  ).toBeVisible();
  const described = operations(requests, 'nexus-endpoint.describe');
  expect(described).toHaveLength(1);
  expect(described[0]?.input).toEqual({ endpointId: 'endpoint-payments' });
  await expect(page.locator('tr[data-linked]')).toContainText('payments');
});

test('[nexus-endpoints] on a phone the detail route opens at its top, not scrolled to the linked row', async ({
  page,
}) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await open(page, endpointHandlers(), `${list}/${workerEndpoint.id}`);
  await expect(page.locator('tr[data-linked]')).toContainText('payments');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
});

test('[nexus-endpoints] an identifier with a slash, a percent sign, a space and a non-ASCII character round-trips through the route', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    endpointHandlers([workerEndpoint, awkwardEndpoint]),
  );
  const link = page.getByRole('link', { name: 'awkward' });
  await expect(link).toHaveAttribute(
    'href',
    `${list}/${encodeURIComponent('team/100% é ep')}`,
  );
  await link.click();
  await expect(
    page.getByRole('heading', { name: 'Endpoint awkward' }),
  ).toBeVisible();
  expect(
    operations(requests, 'nexus-endpoint.describe').map(
      (request) => request.input,
    ),
  ).toEqual([{ endpointId: 'team/100% é ep' }]);
});

test('[nexus-endpoints] the list route and the detail route both resolve, and an empty parameter is the list', async ({
  page,
}) => {
  const { requests } = await open(page, endpointHandlers());
  await expect(
    page.getByRole('table', { name: 'Nexus endpoints', exact: true }),
  ).toBeVisible();
  expect(operations(requests, 'nexus-endpoint.describe')).toHaveLength(0);
  await visit(page, `${list}/endpoint-notifications`);
  await expect(
    page.getByRole('heading', { name: 'Endpoint notifications' }),
  ).toBeVisible();
  await visit(page, `${list}/`);
  await expect(
    page.getByRole('table', { name: 'Nexus endpoints', exact: true }),
  ).toBeVisible();
  await expect(page.locator('[data-endpoint-detail]')).toHaveCount(0);
  await expect(page.locator('[data-route-status="unbuilt"]')).toHaveCount(0);
});

test('[nexus-endpoints] an empty list renders the empty state', async ({
  page,
}) => {
  await open(page, {
    'nexus-endpoint.list': () => ({ data: listing([]) }),
  });
  await expect(
    page.getByText('This server has no Nexus endpoints'),
  ).toBeVisible();
});

test('[nexus-endpoints] a refused list renders the not-authorized reason', async ({
  page,
}) => {
  await open(page, {
    'nexus-endpoint.list': () => ({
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

test('[nexus-endpoints] a page that fails after the first keeps the rows it read', async ({
  page,
}) => {
  await open(page, {
    'nexus-endpoint.list': (input) =>
      (input as { cursor?: string }).cursor === undefined
        ? { data: listing([workerEndpoint], 'next') }
        : {
            error: {
              code: 'INVALID_RESPONSE',
              message: 'The cursor did not advance.',
              retry: 'do-not-retry',
              outcome: 'rejected',
            },
          },
  });
  await expect(
    page.getByText('The endpoint list stopped partway'),
  ).toBeVisible();
  await expect(page.getByText('Charges and refunds')).toBeVisible();
});

test('[nexus-endpoints] deleting goes through a reviewed plan whose apply sends the reviewed digest', async ({
  page,
}) => {
  let applied = false;
  const { requests } = await open(page, {
    ...endpointHandlers(),
    'nexus-endpoint.list': () => ({
      data: listing(
        applied ? [externalEndpoint] : [workerEndpoint, externalEndpoint],
      ),
    }),
    ...planHandlers(() => {
      applied = true;
      return accepted();
    }),
  });
  await page.getByRole('button', { name: 'Review delete of payments' }).click();
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Apply plan: Delete endpoint' })
    .click();
  expect(operations(requests, 'plan.apply')).toHaveLength(0);
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
  await expect(page.getByText('payments is no longer listed')).toBeVisible();
  const prepared = operations(requests, 'plan.prepare');
  expect(prepared[0]?.input).toEqual({
    request: {
      operation: 'nexus-endpoint.delete',
      input: { endpointId: 'endpoint-payments', version: '4' },
    },
  });
  const sent = operations(requests, 'plan.apply')[0]?.input as {
    confirm: string;
    plan: { digest: string };
  };
  expect(sent.confirm).toBe(sent.plan.digest);
  // The row under review stays where it was, marked as no longer listed, so its review does not
  // move (and is not mounted again to prepare a second plan for an endpoint that is gone).
  const row = page
    .getByRole('table', { name: 'Nexus endpoints', exact: true })
    .getByRole('rowheader', { name: /^(Endpoint )?payments/ });
  await expect(row).toHaveCount(1);
  await expect(
    page
      .getByRole('table', { name: 'Nexus endpoints', exact: true })
      .getByText('No longer listed', { exact: true }),
  ).toBeVisible();
  await expect(page.getByText('payments is no longer listed')).toBeVisible();
  expect(operations(requests, 'plan.prepare')).toHaveLength(1);
});

test('[nexus-endpoints] the review offers the direct command where the host allows it, and sends it with no plan', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...endpointHandlers(),
    ...planHandlers(() => accepted()),
    'nexus-endpoint.delete': () => ({
      data: { outcome: 'accepted', observation: {} },
    }),
  });
  await page.getByRole('button', { name: 'Review delete of payments' }).click();
  await expect(
    page.getByRole('button', { name: 'Delete endpoint without plan' }),
  ).toBeVisible();
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Delete endpoint without plan' })
    .click();
  await page.getByRole('button', { name: 'Confirm without plan' }).click();
  await thawTimers(page);
  await expect(page.getByText('Sent without a review')).toBeVisible();
  expect(operations(requests, 'nexus-endpoint.delete')[0]?.input).toEqual({
    endpointId: workerEndpoint.id,
    version: workerEndpoint.version,
  });
  expect(operations(requests, 'plan.apply')).toHaveLength(0);
});

test('[nexus-endpoints] a plan-only host offers no direct command and says so', async ({
  page,
}) => {
  await open(page, {
    ...endpointHandlers(),
    'connection.capabilities': capabilityHandler('review-plan-required'),
    ...planHandlers(() => accepted()),
  });
  await page.getByRole('button', { name: 'Review delete of payments' }).click();
  await expect(page.getByText('Plan-only on this host')).toBeVisible();
  await expect(
    page.locator('.cinder-callout code', { hasText: 'nexus-endpoint.delete' }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /without plan$/ })).toHaveCount(
    0,
  );
});

test('[nexus-endpoints] an update rejected because the endpoint version changed underneath you renders the changed copy', async ({
  page,
}) => {
  const { requests } = await open(page, {
    ...endpointHandlers(),
    ...planHandlers(() => ({
      error: {
        code: 'CONFLICT',
        message: 'The reviewed state changed before apply.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    })),
  });
  await page.getByRole('button', { name: 'Review delete of payments' }).click();
  await expect(page.getByText('Temporal checks the version')).toBeVisible();
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Apply plan: Delete endpoint' })
    .click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
  await expect(
    page.getByText('The reviewed state changed before apply.'),
  ).toBeVisible();
  await expect(
    page.getByText('Prepare a new plan to review the state as it is now.'),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Prepare a new plan' }),
  ).toBeVisible();
  expect(operations(requests, 'plan.apply')).toHaveLength(1);
});

test('[nexus-endpoints] an unknown outcome of the delete renders no retry control', async ({
  page,
}) => {
  await open(page, {
    ...endpointHandlers(),
    ...planHandlers(() => ({
      error: {
        code: 'UNKNOWN_OUTCOME',
        message: 'The answer was lost.',
        retry: 'reconcile-first',
        outcome: 'unknown',
      },
    })),
  });
  await page.getByRole('button', { name: 'Review delete of payments' }).click();
  await freezeTimers(page);
  await page
    .getByRole('button', { name: 'Apply plan: Delete endpoint' })
    .click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
  await expect(
    page.getByText('The outcome of this request is not known'),
  ).toBeVisible();
  const review = page.locator('[data-plan-review]');
  await expect(
    review.getByRole('button', { name: /retry|try again/i }),
  ).toHaveCount(0);
});

test('[nexus-endpoints] no New endpoint control exists and neither nexus-endpoint.create nor nexus-endpoint.update is requested', async ({
  page,
}) => {
  const { requests } = await open(page, endpointHandlers());
  await expect(
    page.getByRole('table', { name: 'Nexus endpoints', exact: true }),
  ).toBeVisible();
  await expect(page.getByRole('button', { name: /new endpoint/i })).toHaveCount(
    0,
  );
  await expect(page.getByRole('link', { name: /new endpoint/i })).toHaveCount(
    0,
  );
  expect(
    requests.filter((request) =>
      ['nexus-endpoint.create', 'nexus-endpoint.update'].includes(
        request.operation,
      ),
    ),
  ).toHaveLength(0);
});

// The row buttons take the same shape on Namespaces, Nexus endpoints and Clusters: a labelled
// Actions row below the other values on a phone, and a short label the Actions column never cuts.
test('[nexus-endpoints] on a phone each row button sits in a labelled Actions row that nothing covers', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page, endpointHandlers());
  const table = page.getByRole('table', {
    name: 'Nexus endpoints',
    exact: true,
  });
  const buttons = table.getByRole('button', { name: /^Review delete of/ });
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

test('[nexus-endpoints] no row button label is cut at 1280 px', async ({
  page,
}) => {
  await open(page, endpointHandlers());
  const table = page.getByRole('table', {
    name: 'Nexus endpoints',
    exact: true,
  });
  const buttons = table.getByRole('button', { name: /^Review delete of/ });
  await expect(buttons.first()).toBeVisible();
  for (const button of await buttons.all()) {
    await expect(button).toHaveText('Review delete');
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

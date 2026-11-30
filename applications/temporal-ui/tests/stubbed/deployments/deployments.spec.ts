import { expect, test, type Locator, type Page } from '@playwright/test';
import {
  accepted,
  all,
  billing,
  capabilities,
  current,
  deploymentHandlers,
  describeData,
  drained,
  draining,
  failure,
  listing,
  orders,
  planHandlers,
  rampSet,
  ramping,
  retired,
  tokenOf,
  versionData,
  world,
  now,
  type StubDeployment,
} from '../../fixtures/deployments/deployments.ts';
import {
  installGatewayStub,
  namespaceListHandler,
  type Envelope,
  type StubHandlers,
} from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { visit } from '../../support/navigation.ts';
import {
  expectListHeld,
  expectSweepHeld,
  measureListPlaceholder,
  placeholderViewports,
  sweepListPlaceholder,
  sweepWidths,
} from '../../fixtures/shared/list-placeholder.ts';
import { freezeTimers, thawTimers } from '../../support/two-press.ts';

const base = '/connections/local/namespaces/default';
const list = `${base}/deployments`;
const detail = (name: string, build: string) =>
  `${list}/${encodeURIComponent(name)}/versions/${encodeURIComponent(build)}`;
const shell = namespaceListHandler(['default', 'payments']);

/** The face of a button, named in Cinder's class: `button-variant-danger`, `button-variant-primary`. */
const faceOf = (button: Locator) =>
  button.evaluate(
    (element) => /button-variant-([a-z-]+)/.exec(element.className)?.[1],
  );

async function open(page: Page, handlers: StubHandlers, path = list) {
  await page.clock.setFixedTime(new Date(now));
  const stub = await installGatewayStub(page, { ...shell, ...handlers });
  await visit(page, path);
  return stub;
}
const operations = (requests: Envelope[], id: string) =>
  requests.filter((request) => request.operation === id);
const listTable = (page: Page) =>
  page.getByRole('table', { name: 'Worker deployments', exact: true });
const versionTable = (page: Page) =>
  page.getByRole('table', { name: 'Versions', exact: true });
const executionsQuery = (query: string) =>
  `${base}/executions?query=${encodeURIComponent(query)}`;
const pinned = (name: string, build: string, status = 'Running') =>
  `TemporalWorkerDeploymentVersion = '${name}:${build}' AND ExecutionStatus = '${status}'`;
/** The two presses of a reviewed apply, with the page's timers held so the arm does not lapse. */
async function apply(page: Page, label: string) {
  await freezeTimers(page);
  await page.getByRole('button', { name: `Apply plan: ${label}` }).click();
  await page.getByRole('button', { name: /press again/i }).click();
  await thawTimers(page);
}
/** The slider's thumb, which the keyboard moves one step at a time. */
const slider = (page: Page) =>
  page.getByRole('slider', { name: 'Share of new runs' });

// ---------------------------------------------------------------------------------------------
// The list

test('[deployments] lists each deployment with its current, ramping and draining versions, and links its name to a build', async ({
  page,
}) => {
  const { requests } = await open(page, deploymentHandlers([orders, billing]));
  await expect(
    page.getByRole('heading', { level: 1, name: 'Deployments' }),
  ).toBeVisible();
  const ordersRow = listTable(page).getByRole('row', { name: /orders/ });
  await expect(ordersRow).toContainText('2026.11.13');
  // A deployment ramping a new version says which build and how much of the traffic it takes.
  await expect(
    ordersRow.getByRole('link', { name: '2026.11.20 at 25%' }),
  ).toHaveAttribute('href', detail('orders', '2026.11.20'));
  // Its name opens the ramping build; a deployment with none opens its current build.
  await expect(
    ordersRow.getByRole('link', { name: 'orders', exact: true }),
  ).toHaveAttribute('href', detail('orders', '2026.11.20'));
  await expect(
    listTable(page)
      .getByRole('row', { name: /billing/ })
      .getByRole('link', { name: 'billing', exact: true }),
  ).toHaveAttribute('href', detail('billing', '2026.11.13'));
  // The draining version's pinned runs link to Executions filtered to exactly those runs.
  await expect(
    ordersRow.getByRole('link', { name: '14 runs pinned' }),
  ).toHaveAttribute('href', executionsQuery(pinned('orders', '2026.11.06')));
  await expect(
    listTable(page).getByRole('row', { name: /billing/ }),
  ).toContainText('None');
  expect(operations(requests, 'deployment.list')).toHaveLength(1);
  expect(operations(requests, 'deployment.describe')).toHaveLength(2);
  expect(operations(requests, 'workflow.count')).toHaveLength(1);
  await expect(page.locator('main')).not.toContainText('Example');
});

test('[deployments] a server without Worker Versioning says so and offers its code', async ({
  page,
}) => {
  await open(page, {
    ...deploymentHandlers(),
    'deployment.list': () =>
      failure('UNSUPPORTED', 'ListWorkerDeployments is not implemented.'),
  });
  const absent = page.locator('[data-worker-versioning="absent"]');
  await expect(absent).toContainText('This server has no Worker Versioning');
  await expect(absent.locator('[data-error-code="UNSUPPORTED"]')).toBeVisible();
  await expect(listTable(page)).toHaveCount(0);
});

test('[deployments] an empty list says there are no deployments yet, and a refused list renders the reason', async ({
  page,
}) => {
  await open(page, {
    ...deploymentHandlers(),
    'deployment.list': () => ({ data: listing([]) }),
  });
  await expect(page.getByText('No deployments yet')).toBeVisible();
  await open(page, {
    ...deploymentHandlers(),
    'deployment.list': () =>
      failure('FORBIDDEN', 'You may not list deployments.'),
  });
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
});

test('[deployments] a deployment whose description is refused still lists, and says its draining versions are not reported', async ({
  page,
}) => {
  await open(page, {
    ...deploymentHandlers([orders, billing]),
    'deployment.describe': (input) => {
      const { deployment } = input as { deployment: string };
      return deployment === 'orders'
        ? failure('FORBIDDEN', 'You may not describe this deployment.')
        : { data: describeData(billing) };
    },
  });
  const row = listTable(page).getByRole('row', { name: /orders/ });
  await expect(row).toContainText('2026.11.13');
  await expect(row.getByText('Not reported')).toHaveCount(1);
});

// ---------------------------------------------------------------------------------------------
// The deployment page

test('[deployments] the title is the deploymentName in the address, in monospace, and the page reads that deployment and its build', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    deploymentHandlers(world()),
    detail('orders', '2026.11.20'),
  );
  const title = page.getByRole('heading', { level: 1 });
  await expect(title.locator('code')).toHaveText('orders');
  // The identifier carries its kind, as the task queue's and the worker's titles do.
  await expect(title.getByText('Deployment', { exact: true })).toBeVisible();
  await expect(page.locator('[data-deployment]')).toBeVisible();
  // The identifier is set in the monospace face, as the table's identifiers are.
  const face = (locator: Locator) =>
    locator.evaluate((element) => getComputedStyle(element).fontFamily);
  expect(await face(title.locator('code'))).toBe(
    await face(versionTable(page).locator('tbody th code').first()),
  );
  const [describe] = operations(requests, 'deployment.describe');
  expect(describe?.input).toEqual({
    namespace: 'default',
    deployment: 'orders',
  });
  const [version] = operations(requests, 'deployment.describe-version');
  expect(version?.input).toMatchObject({
    namespace: 'default',
    deployment: 'orders',
    buildId: '2026.11.20',
  });
  await expect(
    page
      .getByRole('navigation', { name: 'Breadcrumb' })
      .getByRole('link', { name: 'Deployments' }),
  ).toHaveAttribute('href', list);
  // The task queues come from the version read, each linking to its page.
  await expect(page.locator('[data-deployment-queues]')).toContainText(
    'Its workers poll the orders and lab task queues.',
  );
});

for (const [build, step] of [
  ['2026.11.20', 'Watch'],
  ['2026.11.13', 'Drain'],
  ['2026.11.06', 'Drain'],
  ['2026.10.30', 'Retire'],
] as const)
  test(`[deployments] the stepper stands at ${step} for the ${build} version, from its own status`, async ({
    page,
  }) => {
    await open(page, deploymentHandlers(world()), detail('orders', build));
    const stepper = page.getByRole('navigation', {
      name: `Rollout of ${build}`,
    });
    await expect(stepper.locator('[aria-current="step"]')).toContainText(step);
    // Promote is drawn and not offered.
    await expect(stepper).toContainText('Not available here');
    await expect(page.getByRole('button', { name: /promote/i })).toHaveCount(0);
  });

test('[deployments] the stepper position derives from the status deployment.describe-version gives, not the summary', async ({
  page,
}) => {
  const state = world();
  await open(
    page,
    {
      ...deploymentHandlers(state),
      // The summary says the build is draining; its own read says it has drained.
      'deployment.describe-version': (input) => {
        const { buildId } = input as { buildId: string };
        const version = orders.versions.find(
          (entry) => entry.build === buildId,
        );
        return {
          data: versionData(orders, {
            ...(version ?? draining),
            status: 'drained',
          }),
        };
      },
    },
    detail('orders', '2026.11.06'),
  );
  await expect(
    page
      .getByRole('navigation', { name: 'Rollout of 2026.11.06' })
      .locator('[aria-current="step"]'),
  ).toContainText('Retire');
  // A version that is registered and takes no runs has done Create and waits at Ramp.
  const inactive: StubDeployment = {
    ...billing,
    versions: [{ ...current, build: '2026.12.01', status: 'inactive' }],
  };
  await open(
    page,
    deploymentHandlers([inactive]),
    detail('billing', '2026.12.01'),
  );
  await expect(
    page
      .getByRole('navigation', { name: 'Rollout of 2026.12.01' })
      .locator('[aria-current="step"]'),
  ).toContainText('Ramp');
});

test('[deployments] Set ramp sends deployment.set-ramping with the slider value in steps of five from 0 to 100, and the request body is exact', async ({
  page,
}) => {
  const state = world();
  const { requests } = await open(
    page,
    {
      ...deploymentHandlers(state),
      'deployment.set-ramping': () => {
        state[0]!.ramp = 30;
        return rampSet();
      },
    },
    detail('orders', '2026.11.20'),
  );
  const thumb = slider(page);
  await expect(thumb).toHaveAttribute('aria-valuemin', '0');
  await expect(thumb).toHaveAttribute('aria-valuemax', '100');
  await expect(thumb).toHaveAttribute('aria-valuenow', '25');
  await expect(page.getByRole('button', { name: 'Set ramp' })).toBeDisabled();
  await expect(page.getByText('Now 25%')).toBeVisible();
  // One arrow press is one step of five, and the ends hold.
  await thumb.focus();
  await page.keyboard.press('ArrowRight');
  await expect(thumb).toHaveAttribute('aria-valuenow', '30');
  await page.keyboard.press('End');
  await expect(thumb).toHaveAttribute('aria-valuenow', '100');
  await page.keyboard.press('ArrowRight');
  await expect(thumb).toHaveAttribute('aria-valuenow', '100');
  await page.keyboard.press('Home');
  await expect(thumb).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('ArrowLeft');
  await expect(thumb).toHaveAttribute('aria-valuenow', '0');
  await page.keyboard.press('End');
  await page.keyboard.press('Home');
  for (let step = 0; step < 6; step += 1)
    await page.keyboard.press('ArrowRight');
  await expect(thumb).toHaveAttribute('aria-valuenow', '30');
  expect(operations(requests, 'deployment.set-ramping')).toHaveLength(0);
  await page.getByRole('button', { name: 'Set ramp to 30%' }).click();
  await expect(page.getByText('Ramp set to 30%.')).toBeVisible();
  const sent = operations(requests, 'deployment.set-ramping');
  expect(sent).toHaveLength(1);
  expect(sent[0]?.input).toEqual({
    namespace: 'default',
    deployment: 'orders',
    target: { type: 'version', buildId: '2026.11.20' },
    conflictToken: tokenOf(orders),
    percentage: 30,
  });
  // The deployment is read again, so the page says what the server holds now.
  await expect(page.getByText('Now 30%')).toBeVisible();
  expect(operations(requests, 'deployment.describe').length).toBeGreaterThan(1);
  // Setting the ramp is a direct call: no plan is prepared for it.
  expect(operations(requests, 'plan.prepare')).toHaveLength(0);
});

test('[deployments] a ramp of zero is sent as zero', async ({ page }) => {
  const { requests } = await open(
    page,
    {
      ...deploymentHandlers(world()),
      'deployment.set-ramping': () => rampSet(),
    },
    detail('orders', '2026.11.20'),
  );
  await slider(page).focus();
  await page.keyboard.press('Home');
  await page.getByRole('button', { name: 'Set ramp to 0%' }).click();
  await expect(page.getByText('Ramp set to 0%.')).toBeVisible();
  expect(
    operations(requests, 'deployment.set-ramping')[0]?.input,
  ).toMatchObject({
    percentage: 0,
  });
});

test('[deployments] a write rejected because the conflict token is stale says so, reads the deployment again and sends the new token next', async ({
  page,
}) => {
  const state = world();
  let first = true;
  const { requests } = await open(
    page,
    {
      ...deploymentHandlers(state),
      'deployment.set-ramping': () => {
        if (first) {
          first = false;
          // Someone else changed the ramp after this page read it.
          state[0]!.ramp = 40;
          return failure(
            'CONFLICT',
            'The deployment changed since it was read.',
          );
        }
        return rampSet();
      },
    },
    detail('orders', '2026.11.20'),
  );
  const staleToken = tokenOf(orders);
  await slider(page).focus();
  await page.keyboard.press('ArrowRight');
  await page.getByRole('button', { name: 'Set ramp to 30%' }).click();
  const note = page.locator('[data-ramp-write="stale"]');
  await expect(note).toContainText(
    'Someone else changed the ramp. Read it again before setting it.',
  );
  await expect(note.getByText('CONFLICT')).toBeVisible();
  // The page read the deployment again, so it shows what the server holds now.
  await expect(page.getByText('Now 40%')).toBeVisible();
  await expect(slider(page)).toHaveAttribute('aria-valuenow', '40');
  await slider(page).focus();
  await page.keyboard.press('ArrowRight');
  await page.getByRole('button', { name: 'Set ramp to 45%' }).click();
  await expect(page.getByText('Ramp set to 45%.')).toBeVisible();
  const sent = operations(requests, 'deployment.set-ramping');
  expect(sent).toHaveLength(2);
  const tokens = sent.map(
    (request) => (request.input as { conflictToken: string }).conflictToken,
  );
  expect(tokens[0]).toBe(staleToken);
  expect(tokens[1]).toBeDefined();
  expect(tokens[1]).not.toBe(staleToken);
});

test('[deployments] a deployment managed by another identity says its ramp is set there', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    {
      ...deploymentHandlers(world()),
      'deployment.set-ramping': () =>
        failure('FORBIDDEN', 'The deployment is managed by another identity.'),
    },
    detail('orders', '2026.11.20'),
  );
  await slider(page).focus();
  await page.keyboard.press('ArrowRight');
  await page.getByRole('button', { name: 'Set ramp to 30%' }).click();
  const note = page.locator('[data-ramp-write="managed"]');
  await expect(note).toContainText(
    'Another identity manages this deployment, so its ramp is set there.',
  );
  await expect(note.getByText('FORBIDDEN')).toBeVisible();
  expect(operations(requests, 'deployment.set-ramping')).toHaveLength(1);
});

test('[deployments] deleting a drained build goes through a reviewed plan and no direct call is sent', async ({
  page,
}) => {
  const state = world();
  const { requests } = await open(
    page,
    {
      ...deploymentHandlers(state),
      ...planHandlers(() => {
        state[0]!.versions = state[0]!.versions.filter(
          (version) => version.build !== drained.build,
        );
        return accepted();
      }),
    },
    detail('orders', '2026.11.13'),
  );
  await page
    .getByRole('button', { name: `Review deleting ${drained.build}` })
    .click();
  const review = page.locator('[data-plan-review]');
  await expect(review).toContainText('Delete version');
  await expect(review.getByText('Drainage', { exact: true })).toBeVisible();
  await expect(review).toContainText('Drained Nov 15');
  expect(operations(requests, 'plan.prepare')[0]?.input).toEqual({
    request: {
      operation: 'deployment.delete-version',
      input: {
        namespace: 'default',
        deployment: 'orders',
        buildId: drained.build,
      },
    },
  });
  // A delete cannot be undone, so Apply takes the danger face.
  expect(
    await faceOf(
      review.getByRole('button', { name: 'Apply plan: Delete version' }),
    ),
  ).toBe('danger');
  await apply(page, 'Delete version');
  const applied = operations(requests, 'plan.apply');
  expect(applied).toHaveLength(1);
  const sent = applied[0]?.input as {
    confirm: string;
    plan: { digest: string };
  };
  expect(sent.confirm).toBe(sent.plan.digest);
  await expect(page.locator('[data-after-apply="gone"]')).toContainText(
    drained.build,
  );
  await expect(versionTable(page)).not.toContainText(drained.build);
  expect(operations(requests, 'deployment.delete-version')).toHaveLength(0);
});

test('[deployments] deleting the deployment is offered only once it has no versions, goes through a reviewed plan, and says it was deleted', async ({
  page,
}) => {
  const state = world();
  const { requests } = await open(
    page,
    {
      ...deploymentHandlers(state),
      ...planHandlers(() => {
        state.splice(
          state.findIndex((entry) => entry.name === retired.name),
          1,
        );
        return accepted();
      }),
    },
    detail('retired', '2026.11.13'),
  );
  await expect(
    page.getByText('This deployment has no versions.'),
  ).toBeVisible();
  await expect(page.locator('[data-delete-deployment-note]')).toHaveText(
    'It has no versions left, so nothing is serving.',
  );
  await page
    .getByRole('button', { name: 'Review deleting the retired deployment' })
    .click();
  const review = page.locator('[data-plan-review]');
  await expect(review).toContainText('Delete deployment');
  await expect(review).toContainText('Cannot be undone.');
  await expect(review).toContainText('None. Nothing is serving');
  expect(operations(requests, 'plan.prepare')[0]?.input).toEqual({
    request: {
      operation: 'deployment.delete',
      input: { namespace: 'default', deployment: 'retired' },
    },
  });
  await apply(page, 'Delete deployment');
  await expect(page.getByText('retired was deleted')).toBeVisible();
  expect(operations(requests, 'deployment.delete')).toHaveLength(0);
  expect(operations(requests, 'plan.apply')).toHaveLength(1);
});

test('[deployments] a deployment with versions cannot be deleted, and says how many remain', async ({
  page,
}) => {
  await open(page, deploymentHandlers(world()), detail('orders', '2026.11.13'));
  await expect(
    page.getByRole('button', {
      name: 'Review deleting the orders deployment',
    }),
  ).toBeDisabled();
  await expect(page.locator('[data-delete-deployment-note]')).toHaveText(
    'Delete every version first. 4 remain.',
  );
});

test('[deployments] the undrawn operations are not built: no control for them and zero requests', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    deploymentHandlers(world()),
    detail('orders', '2026.11.20'),
  );
  await expect(page.locator('[data-deployment]')).toBeVisible();
  for (const name of [
    /promote/i,
    /make current/i,
    /create (a )?(deployment|version)/i,
    /manager/i,
    /metadata/i,
  ])
    await expect(page.getByRole('button', { name })).toHaveCount(0);
  for (const id of [
    'deployment.set-current',
    'deployment.create',
    'deployment.create-version',
    'deployment.set-manager',
    'deployment.update-version-metadata',
    'deployment.set-ramping',
    'deployment.delete',
    'deployment.delete-version',
  ])
    expect(operations(requests, id)).toHaveLength(0);
});

test('[deployments] a draining version is not deletable, shows its pinned runs and links to Executions with the exact filter', async ({
  page,
}) => {
  const { requests } = await open(
    page,
    deploymentHandlers(world()),
    detail('orders', '2026.11.13'),
  );
  const row = versionTable(page).getByRole('row', {
    name: new RegExp(draining.build),
  });
  const link = row.getByRole('link', { name: '14 runs still pinned' });
  const href = executionsQuery(pinned('orders', draining.build));
  await expect(link).toHaveAttribute('href', href);
  await expect(row.getByRole('button')).toHaveCount(0);
  // Only the drained build has a delete.
  await expect(
    page.getByRole('button', { name: /^Review deleting 20/ }),
  ).toHaveCount(1);
  // The link resolves, with the filter in its query.
  const response = await page.request.get(href);
  expect(response.status()).toBe(200);
  const query = new URL(href, 'http://localhost').searchParams.get('query');
  expect(query).toBe(pinned('orders', draining.build));
  expect(
    operations(requests, 'workflow.count').map(
      (request) =>
        (request.input as { criteria: { query: string } }).criteria.query,
    ),
  ).toContain(pinned('orders', draining.build));
});

test('[deployments] a version that cannot be deleted yet says why, with the pinned runs and a link to them', async ({
  page,
}) => {
  await open(
    page,
    deploymentHandlers(world()),
    detail('orders', draining.build),
  );
  const callout = page.locator('[data-version-cannot-be-deleted]');
  await expect(callout).toContainText(
    `Version ${draining.build} cannot be deleted yet`,
  );
  await expect(callout).toContainText('14 runs still pinned');
  await expect(callout).toContainText(
    'A version can be retired only once none remain.',
  );
  await expect(
    callout.getByRole('link', { name: 'See the pinned runs' }),
  ).toHaveAttribute('href', executionsQuery(pinned('orders', draining.build)));
  // A version that is not draining draws no such callout.
  await visit(page, detail('orders', ramping.build));
  await expect(page.locator('[data-deployment]')).toBeVisible();
  await expect(page.locator('[data-version-cannot-be-deleted]')).toHaveCount(0);
});

test('[deployments] the ramping version shows what its pinned runs are doing from Visibility, and a count that failed is not zero', async ({
  page,
}) => {
  await open(
    page,
    deploymentHandlers(world()),
    detail('orders', ramping.build),
  );
  const watch = page.locator('[data-watch]');
  await expect(
    watch.getByRole('link', { name: '38 running runs' }),
  ).toHaveAttribute('href', executionsQuery(pinned('orders', ramping.build)));
  await expect(
    watch.getByRole('link', { name: '2 failed runs' }),
  ).toHaveAttribute(
    'href',
    executionsQuery(pinned('orders', ramping.build, 'Failed')),
  );
  await expect(watch).toContainText('1,204 tasks waiting on orders, Workflow');
  await open(
    page,
    {
      ...deploymentHandlers(world()),
      'workflow.count': () => failure('UNAVAILABLE', 'Visibility is down.'),
    },
    detail('orders', ramping.build),
  );
  await expect(page.locator('[data-watch]')).toContainText(
    'Running runs pinned to it: not reported',
  );
  await expect(page.locator('[data-watch]')).not.toContainText('0 running');
});

test('[deployments] a pinned count comes from Visibility, which can lag the server, and the table says so', async ({
  page,
}) => {
  await open(page, deploymentHandlers(world()), detail('orders', '2026.11.13'));
  await expect(page.locator('[data-visibility-lag]')).toHaveText(
    'Only a drained version can be deleted. Pinned counts come from Visibility and can lag the server by a few seconds.',
  );
  await open(
    page,
    {
      ...deploymentHandlers(world()),
      'workflow.count': () => failure('UNAVAILABLE', 'Visibility is down.'),
    },
    detail('orders', '2026.11.13'),
  );
  const row = versionTable(page).getByRole('row', {
    name: new RegExp(draining.build),
  });
  await expect(row).toContainText('Pinned runs not reported');
  await expect(row).not.toContainText('0 runs still pinned');
});

test('[deployments] an action held back by a capability result renders its reason instead of the control working', async ({
  page,
}) => {
  const state = world();
  const { requests } = await open(
    page,
    {
      ...deploymentHandlers(state),
      'connection.capabilities': capabilities({
        'deployment.set-ramping': 'host-configuration',
        'deployment.delete-version': 'forbidden',
      }),
    },
    detail('orders', '2026.11.20'),
  );
  // The ramp is held: the slider and Set ramp are disabled, and the reason says why.
  await expect(slider(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(page.getByRole('button', { name: 'Set ramp' })).toBeDisabled();
  await expect(
    page.locator('[data-capability-kind="host-configuration"]'),
  ).toBeVisible();
  // The delete of a version is held: its opener is disabled.
  await expect(
    page.getByRole('button', { name: `Review deleting ${drained.build}` }),
  ).toBeDisabled();
  expect(operations(requests, 'deployment.set-ramping')).toHaveLength(0);
  expect(operations(requests, 'plan.prepare')).toHaveLength(0);
  // On the page of a build that is not ramping, the held delete says why.
  await visit(page, detail('orders', '2026.11.13'));
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
});

test('[deployments] on a plan-required host the ramp is held and a delete review offers no direct path', async ({
  page,
}) => {
  const state = world();
  const { requests } = await open(
    page,
    {
      ...deploymentHandlers(state),
      'connection.capabilities': capabilities({}, 'plan-required'),
      ...planHandlers(() => accepted()),
    },
    detail('orders', '2026.11.20'),
  );
  // Setting the ramp has no plan, so a host that sends only reviewed plans holds it back.
  await expect(slider(page)).toHaveAttribute('aria-disabled', 'true');
  await expect(
    page.locator('[data-capability-kind="plan-required"]'),
  ).toBeVisible();
  // A delete is reviewed anyway, and the review never offers to run it directly.
  await page
    .getByRole('button', { name: `Review deleting ${drained.build}` })
    .click();
  await expect(
    page.getByRole('button', { name: 'Apply plan: Delete version' }),
  ).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Run it directly' }),
  ).toHaveCount(0);
  await expect(page.getByText('Plan-only on this host')).toHaveCount(0);
  expect(operations(requests, 'deployment.set-ramping')).toHaveLength(0);
  expect(operations(requests, 'deployment.delete-version')).toHaveLength(0);
});

test('[deployments] a build the deployment does not list says so and shows the ramping one', async ({
  page,
}) => {
  await open(page, deploymentHandlers(world()), detail('orders', 'missing'));
  await expect(
    page.getByText('Build missing is not in this deployment'),
  ).toBeVisible();
  await expect(
    page.getByRole('slider', { name: 'Share of new runs' }),
  ).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: `Rollout of ${ramping.build}` }),
  ).toBeVisible();
});

test('[deployments] a deployment the server does not know says there is none by that name, and a refused read renders the reason', async ({
  page,
}) => {
  await open(page, deploymentHandlers(world()), detail('nobody', 'b1'));
  await expect(page.getByText('No deployment by this name')).toBeVisible();
  await open(
    page,
    {
      ...deploymentHandlers(world()),
      'deployment.describe': () =>
        failure('FORBIDDEN', 'You may not describe this deployment.'),
    },
    detail('orders', '2026.11.20'),
  );
  await expect(
    page.locator('[data-capability-kind="forbidden"]'),
  ).toBeVisible();
});

test('[deployments] the router has no route at /deployments/versions, and a deployment named versions is addressed at /deployments/versions/versions/b1', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(now));
  const { requests } = await installGatewayStub(page, {
    ...shell,
    ...deploymentHandlers(world()),
  });
  const missing = await visit(page, `${list}/versions`);
  expect(missing?.status()).toBe(404);
  const found = await visit(page, detail('versions', 'b1'));
  expect(found?.status()).toBe(200);
  await expect(
    page.getByRole('heading', { level: 1 }).locator('code'),
  ).toHaveText('versions');
  await expect(versionTable(page)).toContainText('b1');
  const [describe] = operations(requests, 'deployment.describe');
  expect(describe?.input).toEqual({
    namespace: 'default',
    deployment: 'versions',
  });
});

test('[deployments] the version rows carry no selection tint at rest, and only a chosen row is tinted, the current version told apart by its badge', async ({
  page,
}) => {
  await open(page, deploymentHandlers(world()), detail('orders', '2026.11.20'));
  await expect(versionTable(page)).toBeVisible();
  const rows = versionTable(page).locator('tbody tr');
  await expect(rows).toHaveCount(4);
  // The mouse is away from every row, so no hover tint is read as a selection.
  await page.mouse.move(0, 0);
  // A table row is tinted on the row; a stacked card is tinted on the row's `::after`. Both are read.
  const backgrounds = () =>
    rows.evaluateAll((elements) =>
      elements.map(
        (element) =>
          `${getComputedStyle(element).backgroundColor}|${getComputedStyle(element, '::after').backgroundColor}`,
      ),
    );
  const rest = await backgrounds();
  // Every row, the page's own build and the current one included, is drawn alike.
  expect(new Set(rest).size).toBe(1);
  await expect(
    page.locator('tr[data-linked], tr[data-cinder-current]'),
  ).toHaveCount(0);
  // The Current version is told apart by its badge alone.
  await expect(
    versionTable(page)
      .getByRole('row', { name: /2026\.11\.13/ })
      .getByText('Current', { exact: true }),
  ).toBeVisible();
  // Choosing a row, by following its build, tints that row and no other.
  await versionTable(page).getByRole('link', { name: '2026.11.13' }).click();
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Rollout of 2026.11.13' }),
  ).toBeVisible();
  await page.mouse.move(0, 0);
  const chosen = await backgrounds();
  const tinted = chosen.filter((background) => background !== rest[0]);
  expect(tinted).toHaveLength(1);
  expect(chosen[1]).not.toBe(rest[1]);
});

test('[deployments] the page keeps its placeholder until the counts have answered, and a count still being read is never said to be not reported', async ({
  page,
}) => {
  let release: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => (release = resolve));
  const handlers = deploymentHandlers(world());
  await open(
    page,
    {
      ...handlers,
      'workflow.count': async (input) => {
        await wait;
        return handlers['workflow.count']!(input);
      },
    },
    detail('orders', '2026.11.13'),
  );
  await expect(page.locator('[data-state-gate="loading"]')).toBeVisible();
  await expect(page.locator('main')).not.toContainText('not reported');
  release();
  await expect(page.locator('[data-deployment]')).toBeVisible();
  await expect(versionTable(page)).toContainText('14 runs still pinned');
});

test('[deployments] choosing another build keeps the page drawn while that build is read, and does not bring the placeholder back', async ({
  page,
}) => {
  let hold: Promise<void> | undefined;
  let release: () => void = () => undefined;
  const handlers = deploymentHandlers(world());
  await open(
    page,
    {
      ...handlers,
      'deployment.describe-version': async (input) => {
        if ((input as { buildId: string }).buildId === '2026.11.13') await hold;
        return handlers['deployment.describe-version']!(input);
      },
    },
    detail('orders', '2026.11.20'),
  );
  await expect(page.locator('[data-deployment]')).toBeVisible();
  hold = new Promise<void>((resolve) => (release = resolve));
  await versionTable(page).getByRole('link', { name: '2026.11.13' }).click();
  await expect(page.locator('[data-deployment]')).toBeVisible();
  await expect(page.locator('[data-state-gate="loading"]')).toHaveCount(0);
  release();
  await expect(
    page.getByRole('navigation', { name: 'Rollout of 2026.11.13' }),
  ).toBeVisible();
});

test('[deployments] has no layout problems on the list and on the deployment route', async ({
  page,
}) => {
  await open(page, deploymentHandlers(world()));
  await expect(listTable(page)).toBeVisible();
  await assertNoOverlap(page);
  await visit(page, detail('orders', '2026.11.20'));
  await expect(page.locator('[data-deployment]')).toBeVisible();
  await assertNoOverlap(page);
  expect(all.length).toBeGreaterThan(0);
});

// ---------------------------------------------------------------------------------------------
// Edges and placeholders

for (const viewport of [
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
]) {
  test(`[deployments] the stacked rows of the list and of the versions start on the heading's edge at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await open(page, deploymentHandlers(world()));
    await expect(listTable(page)).toBeVisible();
    const edgesOf = () =>
      page.evaluate(() => {
        const textEdge = (element: Element) => {
          const range = document.createRange();
          range.selectNodeContents(element);
          return range.getBoundingClientRect().left;
        };
        return {
          column:
            document.querySelector('h1')?.getBoundingClientRect().left ?? NaN,
          rows: [
            ...document.querySelectorAll(
              '.cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__row',
            ),
          ]
            .map((row) => row.querySelector('th, td'))
            .filter((cell): cell is Element => cell !== null)
            .map(textEdge),
        };
      });
    const listed = await edgesOf();
    if (viewport.width < 700) {
      expect(listed.rows.length).toBe(4);
      for (const left of listed.rows)
        expect(Math.abs(left - listed.column)).toBeLessThanOrEqual(1);
    } else {
      // At 1280 both tables are tables: no row is stacked, so there is no stacked edge to hold.
      expect(listed.rows).toHaveLength(0);
    }
    await visit(page, detail('orders', '2026.11.20'));
    await expect(page.locator('[data-deployment]')).toBeVisible();
    const versions = await edgesOf();
    if (viewport.width < 700) {
      expect(versions.rows.length).toBe(4);
      for (const left of versions.rows)
        expect(Math.abs(left - versions.column)).toBeLessThanOrEqual(1);
    } else {
      expect(versions.rows).toHaveLength(0);
    }
  });
}

async function gateBlocks(
  page: Page,
  path: string,
  held: string,
  viewport: { width: number; height: number },
  loadedMarker: string,
  state: StubDeployment[] = world(),
) {
  await page.setViewportSize(viewport);
  let release: () => void = () => undefined;
  const wait = new Promise<void>((resolve) => (release = resolve));
  const handlers = deploymentHandlers(state);
  await open(
    page,
    {
      ...handlers,
      [held]: async (input) => {
        await wait;
        return handlers[held]!(input);
      },
    },
    path,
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
  const loading = await measure();
  release();
  await expect(page.locator(loadedMarker)).toBeVisible();
  return { loading, loaded: await measure() };
}

for (const viewport of placeholderViewports) {
  test(`[deployments] the loading placeholders hold the header and the blocks where the loaded page puts them at ${viewport.width}`, async ({
    page,
  }) => {
    await page.clock.setFixedTime(new Date(now));
    // The list placeholder holds two deployments; a list of another size is the named exception.
    expectListHeld(
      await measureListPlaceholder(page, {
        path: list,
        held: 'deployment.list',
        handlers: { ...shell, ...deploymentHandlers([orders, billing]) },
        viewport,
        loaded: async (page) => {
          await expect(listTable(page)).toBeVisible();
        },
      }),
    );
    // The page placeholder holds a ramping version with its Watch and Ramp sections; the page of a
    // version that is not ramping, and of a deployment with no versions, are the named exceptions
    // for the content height. The header and the first block hold at every width.
    const held = await gateBlocks(
      page,
      detail('orders', '2026.11.20'),
      'deployment.describe',
      viewport,
      '[data-deployment]',
    );
    expect(
      Math.abs(held.loading.title.height - held.loaded.title.height),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(held.loading.gate.top - held.loaded.gate.top),
      `the page starts ${held.loading.gate.top} loading and ${held.loaded.gate.top} loaded`,
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(held.loading.gate.height - held.loaded.gate.height) /
        held.loaded.gate.height,
      `the page is ${held.loading.gate.height}px loading and ${held.loaded.gate.height}px loaded`,
    ).toBeLessThanOrEqual(0.03);
  });
}

// The widths in between: the list holds at every 20px of screen from 360 to 1400.
test('[deployments] the list placeholder holds the header labels, the rows and the list height at every 20px from 360 to 1400', async ({
  page,
}) => {
  await page.clock.setFixedTime(new Date(now));
  expectSweepHeld(
    await sweepListPlaceholder(page, {
      path: list,
      held: 'deployment.list',
      handlers: { ...shell, ...deploymentHandlers([orders, billing]) },
      widths: sweepWidths,
      loaded: async (page) => {
        await expect(listTable(page)).toBeVisible();
      },
    }),
  );
});

test('[deployments] the page of a version that is not ramping, and of a deployment with no versions, are the named exceptions for the content height and hold the header', async ({
  page,
}) => {
  for (const [name, build] of [
    ['orders', '2026.11.13'],
    ['retired', 'none'],
  ] as const) {
    const held = await gateBlocks(
      page,
      detail(name, build),
      'deployment.describe',
      { width: 1280, height: 800 },
      '[data-deployment]',
    );
    expect(
      Math.abs(held.loading.title.height - held.loaded.title.height),
    ).toBeLessThanOrEqual(2);
    expect(
      Math.abs(held.loading.gate.top - held.loaded.gate.top),
    ).toBeLessThanOrEqual(2);
  }
});

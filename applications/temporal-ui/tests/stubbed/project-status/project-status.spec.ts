import { expect, test, type Page } from '@playwright/test';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { hold } from '../../support/hold.ts';
import { visit } from '../../support/navigation.ts';
import {
  scenario,
  statusHandlers,
  workflowIds,
  type Scenario,
} from '../../fixtures/project-status/stubs.ts';

const path = '/connections/local/namespaces/default/status';

type StatusRequest = {
  namespace: string;
  queues: { taskQueue: string }[];
  executions: { workflowId: string }[];
};

async function open(page: Page, state: Partial<Scenario> = {}) {
  const stub = await installGatewayStub(page, statusHandlers(scenario(state)));
  await visit(page, path);
  await expect(page.getByText(/\d+ of \d+ reads answered/)).toBeVisible();
  return {
    snapshots: () =>
      stub.requests
        .filter((request) => request.operation === 'connection.status')
        .map((request) => request.input as StatusRequest),
  };
}

const queueTable = (page: Page) =>
  page.getByRole('table', { name: 'Task Queues in this snapshot' });
const runTable = (page: Page) =>
  page.getByRole('table', { name: 'Exact Runs in this snapshot' });
const box = (page: Page, name: string) =>
  page.getByRole('checkbox', { name, exact: true });

test('[project-status] the first snapshot samples three queues and five runs and every child answers', async ({
  page,
}) => {
  const stub = await open(page);
  const [request] = stub.snapshots();
  expect(request?.namespace).toBe('default');
  expect(request?.queues.map((queue) => queue.taskQueue)).toEqual([
    'orders',
    'billing',
    'lab',
  ]);
  expect(request?.executions.map((run) => run.workflowId)).toEqual(
    workflowIds.slice(0, 5),
  );
  await expect(page.getByText('9 of 9 reads answered')).toBeVisible();
  await expect(page.getByText('Snapshot 1')).toBeVisible();
  await expect(page.getByText('3 of up to 4 selected.')).toBeVisible();
  await expect(page.getByText('5 of up to 8 selected.')).toBeVisible();
});

test('[project-status] one child fails and the rest still show, each with its own result or error', async ({
  page,
}) => {
  await open(page, {
    queueFailures: { lab: 'DEADLINE_EXCEEDED' },
    runFailures: { 'run-2': 'FORBIDDEN', 'run-4': 'NOT_FOUND' },
  });
  await expect(page.getByText('6 of 9 reads answered')).toBeVisible();
  const lab = queueTable(page).getByRole('row', { name: /lab/ });
  await expect(lab).toContainText('Unavailable');
  await expect(lab).toContainText(
    'The read ran out of time. DEADLINE_EXCEEDED',
  );
  // The time is said once, above, never on a row.
  await expect(lab).not.toContainText(/\d{1,2}:\d{2}:\d{2} [AP]M/);
  await expect(
    page.getByText(/^Started \d{1,2}:\d{2}:\d{2} [AP]M/),
  ).toBeVisible();
  await expect(
    queueTable(page).getByRole('row', { name: /orders/ }),
  ).toContainText('Two pollers are asking for work');
  await expect(
    runTable(page).getByRole('row', { name: /run-2/ }),
  ).toContainText('This connection is not allowed to read it. FORBIDDEN');
  await expect(
    runTable(page).getByRole('row', { name: /run-4/ }),
  ).toContainText('The server does not know this run. NOT_FOUND');
  await expect(
    runTable(page).getByRole('row', { name: /run-1/ }),
  ).toContainText('Completed');
  // An observed run names its workflow type beside its status, as the design's row does.
  await expect(
    runTable(page)
      .getByRole('row', { name: /run-1/ })
      .locator('code', {
        hasText: /^order$/,
      }),
  ).toBeVisible();
});

test('[project-status] a FORBIDDEN child says this connection is not allowed to read it', async ({
  page,
}) => {
  await open(page, { runFailures: { 'run-1': 'FORBIDDEN' } });
  await expect(
    runTable(page).getByRole('row', { name: /run-1/ }),
  ).toContainText('This connection is not allowed to read it');
});

test('[project-status] a NOT_FOUND child says the server does not know this run', async ({
  page,
}) => {
  await open(page, { runFailures: { 'run-1': 'NOT_FOUND' } });
  await expect(
    runTable(page).getByRole('row', { name: /run-1/ }),
  ).toContainText('The server does not know this run');
});

test('[project-status] a DEADLINE_EXCEEDED child says the read ran out of time', async ({
  page,
}) => {
  await open(page, { queueFailures: { orders: 'DEADLINE_EXCEEDED' } });
  await expect(
    queueTable(page).getByRole('row', { name: /orders/ }),
  ).toContainText('The read ran out of time');
});

test('[project-status] the host has no doctor handler, so connection diagnostics need host configuration and not a failure', async ({
  page,
}) => {
  await open(page, { doctor: 'none' });
  await expect(
    page.getByText('Connection diagnostics need host configuration'),
  ).toBeVisible();
  await expect(page.getByText('This is not a failed check.')).toBeVisible();
  await expect(
    page.getByText('Connection diagnostics did not answer'),
  ).toHaveCount(0);
  await expect(
    page.getByRole('table', { name: 'Connection checks' }),
  ).toHaveCount(0);
  await expect(page.getByText('8 of 9 reads answered')).toBeVisible();
});

test('[project-status] doctor answers and a check fails, which is observed, not unavailable', async ({
  page,
}) => {
  await open(page, { doctor: 'failed' });
  await expect(page.getByText('9 of 9 reads answered')).toBeVisible();
  await expect(
    page.getByText('1 check failed: Connectivity. 4 skipped, not failed.'),
  ).toBeVisible();
  const checks = page.getByRole('table', { name: 'Connection checks' });
  await expect(checks.getByRole('row', { name: /Connectivity/ })).toContainText(
    'Fail',
  );
  await expect(checks.getByRole('row', { name: /Namespace/ })).toContainText(
    'Skipped',
  );
});

test('[project-status] the Connection description says what the checks reported, healthy, failed or skipped', async ({
  page,
}) => {
  await open(page);
  await expect(
    page.getByText('All 3 checks that ran passed, 2 skipped.'),
  ).toBeVisible();
  await expect(page.getByText(/Doctor's five read-only checks/)).toHaveCount(0);
});

test('[project-status] a failed Connection check is named in the description and the skipped ones are said not to have failed', async ({
  page,
}) => {
  await open(page, { doctor: 'failed' });
  await expect(
    page.getByText('1 check failed: Connectivity. 4 skipped, not failed.'),
  ).toBeVisible();
});

test('[project-status] when every Connection check is skipped the description says no check ran', async ({
  page,
}) => {
  await open(page, { doctor: 'skipped' });
  await expect(page.getByText('No check ran. 5 were skipped.')).toBeVisible();
  await expect(
    page
      .getByRole('table', { name: 'Connection checks' })
      .getByRole('row', { name: /Connectivity/ }),
  ).toContainText('Skipped');
});

test('[project-status] a doctor read that does not answer is named with its code and the rest is read separately', async ({
  page,
}) => {
  await open(page, { doctor: 'DEADLINE_EXCEEDED' });
  await expect(
    page.getByText('Connection diagnostics did not answer'),
  ).toBeVisible();
  await expect(
    page.getByText('The read ran out of time.').first(),
  ).toBeVisible();
  await expect(queueTable(page)).toBeVisible();
});

test('[project-status] every child fails and the page still reports each failure', async ({
  page,
}) => {
  await open(page, {
    doctor: 'DEADLINE_EXCEEDED',
    queueFailures: {
      orders: 'UNAVAILABLE',
      billing: 'UNAVAILABLE',
      lab: 'UNAVAILABLE',
    },
    runFailures: Object.fromEntries(
      workflowIds.slice(0, 5).map((id) => [id, 'UNAVAILABLE']),
    ),
  });
  await expect(page.getByText('0 of 9 reads answered')).toBeVisible();
  // Three queues and five runs failed alike, so each table says it once, above its rows, and the
  // rows are only the names that were asked about.
  const queuesNone = page.locator('.cinder-callout', {
    hasText: 'None of the Task Queues answered',
  });
  await expect(queuesNone).toContainText(
    'The server did not answer. UNAVAILABLE',
  );
  await expect(queueTable(page).getByRole('row')).toHaveCount(4);
  await expect(queueTable(page).getByText('UNAVAILABLE')).toHaveCount(0);
  const runsNone = page.locator('.cinder-callout', {
    hasText: 'None of the Runs answered',
  });
  await expect(runsNone).toContainText(
    'The server did not answer. UNAVAILABLE',
  );
  await expect(runTable(page).getByRole('row')).toHaveCount(6);
  // One line per table, not one per row: two callouts say UNAVAILABLE and no row does.
  await expect(page.locator('[data-error-code="UNAVAILABLE"]')).toHaveCount(2);
});

test('[project-status] every Run missing says so once, in the plural', async ({
  page,
}) => {
  await open(page, {
    runFailures: Object.fromEntries(
      workflowIds.slice(0, 5).map((id) => [id, 'NOT_FOUND']),
    ),
  });
  const none = page.locator('.cinder-callout', {
    hasText: 'None of the Runs answered',
  });
  await expect(none).toContainText(
    'The server does not know these runs. NOT_FOUND',
  );
  await expect(page.locator('[data-error-code="NOT_FOUND"]')).toHaveCount(1);
});

test('[project-status] rows that failed differently each keep their own sentence and code', async ({
  page,
}) => {
  await open(page, {
    runFailures: { 'run-1': 'NOT_FOUND', 'run-2': 'FORBIDDEN' },
  });
  await expect(page.getByText('None of the Runs answered')).toHaveCount(0);
  await expect(
    runTable(page).getByRole('row', { name: /run-1/ }),
  ).toContainText('NOT_FOUND');
  await expect(
    runTable(page).getByRole('row', { name: /run-2/ }),
  ).toContainText('FORBIDDEN');
});

test('[project-status] an empty selection is valid and sends a snapshot with no queues and no runs', async ({
  page,
}) => {
  const stub = await open(page);
  for (const name of ['orders', 'billing', 'lab'])
    await box(page, name).uncheck();
  for (const id of workflowIds.slice(0, 5)) {
    await box(page, id).uncheck();
  }
  await page.getByRole('button', { name: 'Take a new snapshot' }).click();
  await expect(page.getByText('Snapshot 2')).toBeVisible();
  const last = stub.snapshots().at(-1);
  expect(last?.queues).toEqual([]);
  expect(last?.executions).toEqual([]);
  await expect(
    page.getByText(
      'No Task Queue is selected. Pick one below to see it in the next snapshot.',
    ),
  ).toBeVisible();
  await expect(page.getByText('No Run is selected.')).toBeVisible();
  await expect(page.getByText('1 of 1 reads answered')).toBeVisible();
});

test('[project-status] four queues and eight runs is the limit and the checkbox is disabled at it', async ({
  page,
}) => {
  await open(page);
  await box(page, 'notifications').check();
  await expect(box(page, 'compliance')).toBeDisabled();
  await expect(box(page, 'search')).toBeDisabled();
  await expect(box(page, 'notifications')).toBeEnabled();
  await expect(
    page.getByText('That is the limit; clear one to pick another.').first(),
  ).toBeVisible();
  for (const id of workflowIds.slice(5, 8)) {
    await box(page, id).check();
  }
  await expect(box(page, 'run-9')).toBeDisabled();
  await expect(box(page, 'run-10')).toBeDisabled();
  await expect(page.getByText('8 of up to 8 selected.')).toBeVisible();
});

test('[project-status] a changed selection says to take a new snapshot to include it until the next snapshot', async ({
  page,
}) => {
  const stub = await open(page);
  await expect(
    page.getByText('Take a new snapshot to include it.'),
  ).toHaveCount(0);
  await box(page, 'search').check();
  await expect(
    page.getByText('Take a new snapshot to include it.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Take a new snapshot' }).click();
  await expect(page.getByText('Snapshot 2')).toBeVisible();
  await expect(
    page.getByText('Take a new snapshot to include it.'),
  ).toHaveCount(0);
  expect(
    stub
      .snapshots()
      .at(-1)
      ?.queues.map((queue) => queue.taskQueue),
  ).toContain('search');
});

test('[project-status] Take a new snapshot is the one snapshot button and no scenario Select exists', async ({
  page,
}) => {
  await open(page);
  await expect(
    page.getByRole('button', { name: 'Take a new snapshot' }),
  ).toHaveCount(1);
  await expect(page.getByRole('combobox')).toHaveCount(0);
  await expect(page.getByText(/Example/)).toHaveCount(0);
});

test('[project-status] the browser takes repeated snapshots and the NDJSON watch stream is the CLI’s', async ({
  page,
}) => {
  await open(page);
  await expect(
    page.getByText('The browser takes repeated snapshots'),
  ).toBeVisible();
  await expect(page.getByText('--watch')).toBeVisible();
  await expect(page.getByText(/that stream is the CLI/)).toBeVisible();
});

test('[project-status] the snapshot headline carries its number and tone', async ({
  page,
}) => {
  await open(page, { runFailures: { 'run-1': 'NOT_FOUND' } });
  await expect(page.getByText('Snapshot 1')).toBeVisible();
  await page.getByRole('button', { name: 'Take a new snapshot' }).click();
  await expect(page.getByText('Snapshot 2')).toBeVisible();
  await expect(page.getByText('8 of 9 reads answered')).toBeVisible();
});

test('[project-status] a task queue links to its page when the host links it and a run shows the placeholder link', async ({
  page,
}) => {
  await open(page);
  await expect(
    queueTable(page).getByRole('link', { name: 'orders' }),
  ).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/task-queues/orders/workflow',
  );
  await expect(
    runTable(page).getByRole('link', { name: 'run-1' }),
  ).toHaveAttribute(
    'href',
    /\/connections\/local\/namespaces\/default\/workflows\/run-1\/runs\/00000000-0000-4000-8000-000000000001$/,
  );
});

test('[project-status] has no layout problems on the namespace status route', async ({
  page,
}) => {
  await open(page, {
    queueFailures: { lab: 'DEADLINE_EXCEEDED' },
    runFailures: { 'run-2': 'FORBIDDEN' },
  });
  await assertNoOverlap(page);
});

test('[project-status] while the first snapshot is taken it shows a placeholder in the shape of the page, never a line of text, with its sections headed', async ({
  page,
}) => {
  const gate = hold();
  const handlers = statusHandlers(scenario());
  const answer = handlers['connection.status'];
  if (answer === undefined) throw new Error('No connection.status handler');
  await installGatewayStub(page, {
    ...handlers,
    'connection.status': async (input) => {
      await gate.released;
      return answer(input);
    },
  });
  await visit(page, path);
  const loading = page.locator('[data-state-gate="loading"]', {
    hasText: 'Loading the first snapshot',
  });
  await expect(loading).toBeVisible();
  await expect(page.getByText(/^Taking the first snapshot/)).toHaveCount(0);
  await expect(
    page.getByRole('heading', { level: 1, name: 'Project status' }),
  ).toBeVisible();
  // The headed sections are drawn while the snapshot is read. What to sample waits for it.
  for (const name of ['Connection', 'Task Queues', 'Runs', 'What to sample'])
    await expect(
      page.getByRole('heading', { level: 2, name, exact: true }),
    ).toBeVisible();
  await expect(
    page.locator('[data-state-gate="loading"]').last(),
  ).toContainText('Loading what to sample');
  gate.release();
  await expect(page.getByText('9 of 9 reads answered')).toBeVisible();
});

test('[project-status] a snapshot that cannot be taken says so as a sentence with its code', async ({
  page,
}) => {
  const handlers = statusHandlers(scenario());
  await installGatewayStub(page, {
    ...handlers,
    'connection.status': () => ({
      error: {
        code: 'UNAVAILABLE',
        message: 'Temporal is down.',
        retry: 'safe-to-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await visit(page, path);
  const callout = page.locator('.cinder-callout', {
    hasText: 'The snapshot could not be taken',
  });
  await expect(callout).toContainText('Temporal is down. UNAVAILABLE');
  await expect(callout.locator('[data-error-code="UNAVAILABLE"]')).toHaveCSS(
    'font-family',
    /mono/i,
  );
  // One button takes a snapshot, so the failure points to it and does not repeat it.
  await expect(callout.getByRole('button')).toHaveCount(0);
  await expect(callout).toContainText('Take a new snapshot below');
  await expect(
    page.getByRole('button', { name: 'Take a new snapshot' }),
  ).toHaveCount(1);
});

test('[project-status] queue names, workflow IDs and the code of an error are monospace', async ({
  page,
}) => {
  await open(page, { queueFailures: { lab: 'DEADLINE_EXCEEDED' } });
  await expect(page.locator('label[for="pick-queue-orders"]')).toHaveCSS(
    'font-family',
    /mono/i,
  );
  await expect(page.locator('[data-error-code="DEADLINE_EXCEEDED"]')).toHaveCSS(
    'font-family',
    /mono/i,
  );
  await expect(
    queueTable(page).getByRole('link', { name: 'orders' }).locator('code'),
  ).toHaveCSS('font-family', /mono/i);
});

test('[project-status] a value every row shares is said once: no result or time column, and a status every Run shares is not on each choice', async ({
  page,
}) => {
  await open(page);
  for (const table of [queueTable(page), runTable(page)]) {
    await expect(
      table.getByRole('columnheader', { name: 'Result' }),
    ).toHaveCount(0);
    await expect(
      table.getByRole('columnheader', { name: 'Time of read' }),
    ).toHaveCount(0);
  }
  // The picker neither states the shared status nor repeats the limit the Runs section gives.
  await expect(
    page.getByText(/^(All \d+ offered are|The one offered is) /),
  ).toHaveCount(0);
  await expect(page.getByText('Pick up to')).toHaveCount(0);
  await expect(box(page, 'run-1')).toBeVisible();
  await expect(page.getByRole('checkbox', { name: /Completed/ })).toHaveCount(
    0,
  );
});

test('[project-status] only the run id in a choice is monospace, not a status beside it', async ({
  page,
}) => {
  await open(page);
  await expect(page.locator('label[for^="pick-run-"]').first()).toHaveCSS(
    'font-family',
    /mono/i,
  );
});

test('[project-status] the callout shares the heading start edge and the table end edge', async ({
  page,
}) => {
  await open(page);
  const heading = await page.getByRole('heading', { level: 1 }).boundingBox();
  const callout = await page
    .locator('.cinder-callout', {
      hasText: 'The browser takes repeated snapshots',
    })
    .boundingBox();
  const table = await page.locator('main .fit').first().boundingBox();
  expect(callout?.x).toBeCloseTo(heading?.x ?? -1, 0);
  expect((callout?.x ?? 0) + (callout?.width ?? 0)).toBeCloseTo(
    (table?.x ?? 0) + (table?.width ?? 0),
    0,
  );
});

test('[project-status] addresses and the namespace in what a check found are monospace, and the prose around them is not', async ({
  page,
}) => {
  await open(page);
  const checks = page.getByRole('table', { name: 'Connection checks' });
  const connectivity = checks.getByRole('row', { name: /Connectivity/ });
  await expect(
    connectivity.locator('code', { hasText: '127.0.0.1:7233' }),
  ).toHaveCSS('font-family', /mono/i);
  await expect(
    checks
      .getByRole('row', { name: /Namespace/ })
      .locator('code', { hasText: 'default' }),
  ).toHaveCSS('font-family', /mono/i);
  await expect(connectivity.getByText(/^Connected to/)).not.toHaveCSS(
    'font-family',
    /mono/i,
  );
});

test('[project-status] every section sits one section gap under what is above it', async ({
  page,
}) => {
  await open(page);
  const gaps = await page.evaluate(() => {
    const container = document.querySelector('main .sections');
    if (container === null) throw new Error('No sections');
    // Cinder's section step, read as the height of a block that token tall.
    const ruler = document.createElement('div');
    ruler.style.cssText =
      'position:absolute;visibility:hidden;block-size:var(--cinder-space-8)';
    document.body.appendChild(ruler);
    const step = ruler.getBoundingClientRect().height;
    ruler.remove();
    const sections = [...container.children];
    const measured = sections.map((section, index) => {
      const above =
        index === 0 ? container.previousElementSibling : sections[index - 1];
      return (
        section.getBoundingClientRect().top -
        (above?.getBoundingClientRect().bottom ?? 0)
      );
    });
    return { step, measured };
  });
  expect(gaps.measured.length).toBe(4);
  // The step is the whole distance: a container gap stacked on Cinder's section margin made 56px.
  for (const gap of gaps.measured) expect(gap).toBeCloseTo(gaps.step, 0);
});

test('[project-status] the snapshot label says why the dot is not online when the headline cannot', async ({
  page,
}) => {
  await open(page, { doctor: 'failed' });
  await expect(page.getByText('Snapshot 1, a check failed')).toBeVisible();
});

test('[project-status] a host with no doctor handler says so beside the snapshot number', async ({
  page,
}) => {
  await open(page, { doctor: 'none' });
  await expect(page.getByText('Snapshot 1, no doctor handler')).toBeVisible();
});

test('[project-status] with no Task Queue and no Run to offer, the empty case is said once, in its section, and no empty pick group is drawn', async ({
  page,
}) => {
  await open(page, { queues: [], runs: 0 });
  // The empty case lives in the section's own line, with the instruction to start a worker.
  const queues = page.locator('section', {
    has: page.getByRole('heading', { name: 'Task Queues', level: 2 }),
  });
  await expect(queues).toContainText(
    'No worker is polling a Task Queue in this namespace, so none is listed. Enter the name of a Task Queue below to read it, or start a worker on one, then take a new snapshot to list it here.',
  );
  await expect(page.getByText('No worker is polling')).toHaveCount(1);
  await expect(page.getByText('start a worker on one')).toHaveCount(1);
  await expect(page.getByText('This namespace has no recent Runs')).toHaveCount(
    1,
  );
  await expect(page.getByText('Start a Workflow, then take')).toHaveCount(1);
  // No pick group without a pick, but a queue can still be named: the picker keeps its entry.
  await expect(page.locator('fieldset')).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Task Queues' })).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'Exact Runs' })).toHaveCount(0);
  await expect(
    page.getByRole('heading', { name: 'What to sample' }),
  ).toBeVisible();
  await expect(page.getByLabel('Add a Task Queue by name')).toBeVisible();
  await expect(
    page.getByRole('button', { name: 'Take a new snapshot' }),
  ).toBeVisible();
});

test('[project-status] a section that is only a description ends where its text ends, one section step above the next heading', async ({
  page,
}) => {
  await open(page, { queues: [], runs: 0 });
  const measured = await page.evaluate(() => {
    const ruler = document.createElement('div');
    ruler.style.cssText =
      'position:absolute;visibility:hidden;block-size:var(--cinder-space-8)';
    document.body.appendChild(ruler);
    const step = ruler.getBoundingClientRect().height;
    ruler.remove();
    const rows = [...document.querySelectorAll('main section')].map(
      (section) => ({
        title: section.querySelector('h2')?.textContent?.trim() ?? '',
        bottom: section.getBoundingClientRect().bottom,
        textBottom:
          section
            .querySelector('.cinder-section__description')
            ?.getBoundingClientRect().bottom ?? -1,
        headingTop:
          section.querySelector('h2')?.getBoundingClientRect().top ?? -1,
        contentHeight:
          section
            .querySelector('.cinder-section__content')
            ?.getBoundingClientRect().height ?? 0,
      }),
    );
    return { step, rows };
  });
  const queues = measured.rows.find((row) => row.title === 'Task Queues');
  const runs = measured.rows.find((row) => row.title === 'Runs');
  expect(queues?.contentHeight).toBe(0);
  expect(runs?.contentHeight).toBe(0);
  // The section ends at the bottom of its description, within a pixel.
  expect(
    Math.abs((queues?.bottom ?? 0) - (queues?.textBottom ?? 0)),
  ).toBeLessThan(1);
  expect(Math.abs((runs?.bottom ?? 0) - (runs?.textBottom ?? 0))).toBeLessThan(
    1,
  );
  // And the next heading is one section step under that text, not the step and a header margin.
  const gap = (runs?.headingTop ?? 0) - (queues?.textBottom ?? 0);
  expect(Math.abs(gap - measured.step)).toBeLessThan(2);
});

test('[project-status] a pick group says nothing under its options until its limit is reached, and then within 8px of them', async ({
  page,
}) => {
  await open(page);
  const helpers = () =>
    page.locator('main .cinder-checkbox-group__description').count();
  expect(await helpers()).toBe(0);
  // Four queues and eight runs is each limit; the helper is the one sentence the Runs and Task
  // Queues sections do not already say.
  await box(page, 'notifications').check();
  for (const id of workflowIds.slice(5, 8)) await box(page, id).check();
  expect(await helpers()).toBe(2);
  const gaps = await page.evaluate(() =>
    [...document.querySelectorAll('main .cinder-checkbox-group')].map(
      (group) => ({
        legend:
          group.querySelector('legend')?.textContent?.trim().slice(0, 30) ?? '',
        gap:
          (group
            .querySelector('.cinder-checkbox-group__description')
            ?.getBoundingClientRect().top ?? -1) -
          (group
            .querySelector('.cinder-checkbox-group__items')
            ?.getBoundingClientRect().bottom ?? 0),
      }),
    ),
  );
  expect(gaps.map((entry) => entry.legend)).toEqual([
    'Task Queues',
    'Exact Runs',
  ]);
  for (const { gap } of gaps) {
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThanOrEqual(8.5);
  }
});

const addInput = (page: Page) => page.getByLabel('Add a Task Queue by name');
const addButton = (page: Page) =>
  page.getByRole('button', { name: 'Add Task Queue' });

test('[project-status] a Task Queue no worker polls can be named, and the next snapshot reads it under the connection and namespace', async ({
  page,
}) => {
  const stub = await open(page);
  await addInput(page).fill('backlog-only');
  await addButton(page).click();
  await expect(box(page, 'backlog-only')).toBeChecked();
  await expect(page.getByText('4 of up to 4 selected.')).toBeVisible();
  await expect(addInput(page)).toHaveValue('');
  await page.getByRole('button', { name: 'Take a new snapshot' }).click();
  await expect(page.getByText('10 of 10 reads answered')).toBeVisible();
  const request = stub.snapshots().at(-1);
  expect(request?.namespace).toBe('default');
  expect(request?.queues).toEqual([
    ...['orders', 'billing', 'lab'].map((taskQueue) => ({
      kind: 'task-queue',
      connectionId: 'local',
      namespace: 'default',
      taskQueue,
    })),
    {
      kind: 'task-queue',
      connectionId: 'local',
      namespace: 'default',
      taskQueue: 'backlog-only',
    },
  ]);
  await expect(
    queueTable(page).getByRole('row', { name: /backlog-only/ }),
  ).toBeVisible();
});

test('[project-status] with an empty Worker registry a queue is still named, read, and keyed by Enter', async ({
  page,
}) => {
  const stub = await open(page, { queues: [], runs: 0 });
  expect(stub.snapshots()[0]?.queues).toEqual([]);
  await addInput(page).fill('  known-queue  ');
  await addInput(page).press('Enter');
  await expect(box(page, 'known-queue')).toBeChecked();
  await page.getByRole('button', { name: 'Take a new snapshot' }).click();
  await expect(
    queueTable(page).getByRole('row', { name: /known-queue/ }),
  ).toBeVisible();
  expect(
    stub
      .snapshots()
      .at(-1)
      ?.queues.map((queue) => queue.taskQueue),
  ).toEqual(['known-queue']);
});

test('[project-status] a queue supplied by the registry and by name is one choice, once in the request, and the limit of four holds for the combined selection', async ({
  page,
}) => {
  const stub = await open(page);
  // Named, and also reported by a worker: one checkbox, still one entry.
  await addInput(page).fill('lab');
  await addButton(page).click();
  await expect(
    page.getByRole('checkbox', { name: 'lab', exact: true }),
  ).toHaveCount(1);
  await addInput(page).fill('extra');
  await addButton(page).click();
  await expect(box(page, 'extra')).toBeChecked();
  // Four are selected: another is refused, with the reason, and is not added.
  await addInput(page).fill('fifth');
  await addButton(page).click();
  await expect(page.getByText(/That is the limit/).first()).toBeVisible();
  await expect(box(page, 'fifth')).toHaveCount(0);
  await page.getByRole('button', { name: 'Take a new snapshot' }).click();
  await expect(page.getByText('10 of 10 reads answered')).toBeVisible();
  const names = stub
    .snapshots()
    .at(-1)
    ?.queues.map((queue) => queue.taskQueue);
  expect(names).toEqual(['orders', 'billing', 'lab', 'extra']);
  expect(new Set(names).size).toBe(names?.length);
});

test('[project-status] a workflow-only queue says which task type each poller and backlog count describes', async ({
  page,
}) => {
  await open(page, { activityQueues: ['lab'] });
  const lab = queueTable(page).getByRole('row', { name: /lab/ });
  const workflow = lab.locator('[data-task-type="workflow"]');
  const activity = lab.locator('[data-task-type="activity"]');
  await expect(workflow).toContainText('Workflow');
  await expect(workflow).toContainText('2 pollers');
  await expect(workflow).toContainText('12 waiting');
  // A zero is a count; a backlog the server did not report is said so, and is not zero.
  await expect(activity).toContainText('Activity');
  await expect(activity).toContainText('0 pollers');
  await expect(activity).toContainText('Backlog not reported');
  await expect(activity).not.toContainText('0 waiting');
});

for (const viewport of [
  { width: 375, height: 800 },
  { width: 1280, height: 800 },
]) {
  test(`[project-status] Tab gives the snapshot button a painted focus indicator at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport);
    await open(page);
    const button = page.getByRole('button', { name: 'Take a new snapshot' });
    const paint = () =>
      button.evaluate((element) => {
        const style = getComputedStyle(element);
        return {
          focused: element.matches(':focus-visible'),
          outline: `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor}`,
          shadow: style.boxShadow,
          // A ring still fading in from a transparent shadow paints nothing yet.
          fading: element
            .getAnimations()
            .some(
              (animation) =>
                animation instanceof CSSTransition &&
                animation.transitionProperty === 'box-shadow',
            ),
        };
      });
    const resting = await paint();
    expect(resting.focused).toBe(false);
    // Tab from the field before it, so the focus is the keyboard's.
    await box(page, 'orders').focus();
    for (let step = 0; step < 40; step += 1) {
      await page.keyboard.press('Tab');
      if (
        await button.evaluate((element) => element === document.activeElement)
      )
        break;
    }
    await expect(button).toBeFocused();
    // Read as focus lands: the ring is already painted, a gap and a ring beyond it, not fading in.
    const focused = await paint();
    expect(focused.focused).toBe(true);
    expect(focused.fading).toBe(false);
    expect(focused.shadow).not.toBe(resting.shadow);
    expect(focused.shadow).toMatch(/0px 0px 0px 2px.*0px 0px 0px 4px/);
    expect(focused.shadow).not.toContain('oklab(0 0 0 / 0)');
  });
}

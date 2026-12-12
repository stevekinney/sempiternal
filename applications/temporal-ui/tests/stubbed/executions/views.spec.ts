import { expect, test, type Page } from '@playwright/test';
import { sealSavedViewBundle } from 'sempiternal-web';
import {
  entry,
  namespace,
  orders,
  savedView,
  searchPages,
  viewStore,
} from '../../fixtures/executions/stub-data.ts';
import {
  appliedFilters,
  closeFilterSheet,
  open,
  rowCount,
  typeQuery,
} from './support.ts';

const failedOrders = savedView(
  'failed-orders',
  "WorkflowType = 'order' AND ExecutionStatus = 'Failed'",
  604_800,
);
const slowApprovals = savedView(
  'slow-approvals',
  "WorkflowType = 'approval' AND ExecutionStatus = 'Running'",
);

const dialog = (page: Page) => page.getByRole('dialog');
/** The Views menu button in the page header: its name is "Views", or the open view's title. */
const viewsButton = (page: Page) =>
  page.locator('main button[aria-haspopup="menu"]').first();
const moreButton = (page: Page) => page.getByRole('button', { name: 'More' });
async function openViews(page: Page) {
  await viewsButton(page).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  return menu;
}
async function chooseView(page: Page, title: string) {
  const menu = await openViews(page);
  await menu.getByRole('menuitemradio', { name: title }).click();
}

test('[executions] view.list fills the Views menu with the built-in and saved views, under human titles', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(page, { ...searchPages([orders(5)]), ...store.handlers });
  const menu = await openViews(page);
  // The title is the item's name, and the identifier it comes from is its tooltip's.
  for (const title of [
    'No view',
    'Recent failures',
    'Task issues',
    'Failed orders',
  ])
    await expect(
      menu.getByRole('menuitemradio', { name: title }),
    ).toBeVisible();
  await expect(menu.getByRole('menuitemradio')).toHaveCount(4);
  await expect(
    menu.getByRole('menuitemradio', { name: 'No view' }),
  ).toHaveAttribute('aria-checked', 'true');
  await expect(menu.getByRole('group', { name: 'Built in' })).toBeVisible();
  await expect(menu.getByRole('group', { name: 'Saved' })).toBeVisible();
  expect(store.calls.list).toBe(1);
});

test('[executions] choosing a view runs it through view.run, shows its query in the box and its window as chips, and keeps the time of the run in a tooltip', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(page, { ...searchPages([orders(5)]), ...store.handlers });
  await chooseView(page, 'Failed orders');
  await expect(page).toHaveURL(/[?&]view=failed-orders(&|$)/);
  await expect(rowCount(page)).toHaveCount(3);
  expect(store.calls.run[0]).toMatchObject({
    namespace,
    name: 'failed-orders',
    pageSize: 25,
  });
  await expect(viewsButton(page)).toHaveText('Failed orders');
  // The box holds the query the view ran, window included, so the person can read what it is.
  const box = page.getByRole('textbox', { name: 'Visibility query' });
  await expect(box).toHaveValue(
    /^\(WorkflowType = 'order' AND ExecutionStatus = 'Failed'\) AND StartTime >= "2026-11-13T21:45:00\.000Z"$/,
  );
  // The chips read the same text: the view, its own clauses, then the window.
  const applied = await appliedFilters(page);
  await expect(
    applied.getByRole('button', { name: 'Remove filter View: Failed orders' }),
  ).toBeVisible();
  await expect(
    applied.getByRole('button', { name: 'Edit filter Status: Failed' }),
  ).toBeVisible();
  await expect(
    applied.getByRole('button', {
      name: /^Edit filter Started: at or after Nov 13/,
    }),
  ).toBeVisible();
  await closeFilterSheet(page);
  // The time of the run is in the view chip's tooltip and nowhere else in the page.
  await expect(page.getByText(/^As of /)).toHaveCount(0);
});

test("[executions] removing the view chip leaves the view and keeps the query as the person's own", async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(page, { ...searchPages([orders(5)]), ...store.handlers });
  await chooseView(page, 'Failed orders');
  await expect(rowCount(page)).toHaveCount(3);
  await (
    await appliedFilters(page)
  )
    .getByRole('button', { name: 'Remove filter View: Failed orders' })
    .click();
  await closeFilterSheet(page);
  await expect(page).not.toHaveURL(/view=/);
  await expect(page).toHaveURL(/query=/);
  await expect(viewsButton(page)).toHaveText('Views');
  const kept = await appliedFilters(page);
  await expect(
    kept.getByRole('button', { name: /^Remove filter View:/ }),
  ).toHaveCount(0);
  await expect(
    kept.getByRole('button', { name: 'Edit filter Status: Failed' }),
  ).toBeVisible();
});

test('[executions] editing the text of a view leaves it, and drops the exact-Run details that only a view can have', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(page, { ...searchPages([orders(5)]), ...store.handlers });
  await chooseView(page, 'Failed orders');
  await expect(viewsButton(page)).toHaveText('Failed orders');
  await moreButton(page).click();
  await page
    .getByRole('menuitemcheckbox', { name: 'Add exact-Run details' })
    .click();
  await expect(page).toHaveURL(/enrich=on/);
  await typeQuery(page, "WorkflowType = 'approval'");
  await expect(page).not.toHaveURL(/view=|enrich=/);
  await expect(viewsButton(page)).toHaveText('Views');
});

test('[executions] a link that names a view opens it, which is how Attention links here', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(
    page,
    { ...searchPages([orders(5)]), ...store.handlers },
    '/connections/local/namespaces/orders/executions?view=failed-orders',
  );
  await expect(viewsButton(page)).toHaveText('Failed orders');
  await expect(rowCount(page)).toHaveCount(3);
});

test('[executions] a built-in view cannot be changed or deleted', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(page, { ...searchPages([orders(5)]), ...store.handlers });
  await chooseView(page, 'Recent failures');
  const menu = await openViews(page);
  await expect(menu.getByRole('menuitem', { name: /Delete view/ })).toHaveCount(
    0,
  );
  // Saving over its name is refused before anything is sent.
  await menu
    .getByRole('menuitem', { name: /Save current query as view/ })
    .click();
  await dialog(page)
    .getByLabel('Name', { exact: true })
    .fill('recent-failures');
  await page.getByRole('button', { name: 'Save view' }).click();
  await expect(
    page.getByText('recent-failures is a built-in view and is read-only'),
  ).toBeVisible();
  expect(store.calls.save).toHaveLength(0);
});

test('[executions] saving a view sends view.save with its name, query and window, and an invalid name sends nothing', async ({
  page,
}) => {
  const store = viewStore();
  await open(page, { ...searchPages([orders(5)]), ...store.handlers });
  // With nothing in the box there is nothing to save, and the item says what to do.
  let menu = await openViews(page);
  const save = menu.getByRole('menuitem', {
    name: /Save current query as view/,
  });
  await expect(save).toBeDisabled();
  await expect(save).toContainText('Add a filter or type a query first');
  await page.keyboard.press('Escape');
  await typeQuery(page, "WorkflowType = 'approval'");
  menu = await openViews(page);
  await menu
    .getByRole('menuitem', { name: /Save current query as view/ })
    .click();
  await dialog(page)
    .getByLabel('Name', { exact: true })
    .fill('Not A Valid Name');
  await page.getByRole('button', { name: 'Save view' }).click();
  await expect(
    page.getByText(/Use lowercase letters, digits and dashes/),
  ).toBeVisible();
  expect(store.calls.save).toHaveLength(0);
  await dialog(page).getByLabel('Name', { exact: true }).fill('slow-approvals');
  await dialog(page).getByLabel('Window', { exact: true }).selectOption('3600');
  await page.getByRole('button', { name: 'Save view' }).click();
  await expect(page).toHaveURL(/[?&]view=slow-approvals(&|$)/);
  expect(store.calls.save).toEqual([
    {
      name: 'slow-approvals',
      preset: {
        version: 1,
        criteria: { namespace, query: "WorkflowType = 'approval'" },
      },
      sinceSeconds: 3600,
    },
  ]);
  await expect(page.getByText('Saved view slow-approvals')).toBeVisible();
  // The list is read again, so the new view is in the menu.
  menu = await openViews(page);
  await expect(
    menu.getByRole('menuitemradio', { name: 'Slow approvals' }),
  ).toBeVisible();
  await expect(menu.getByRole('menuitemradio')).toHaveCount(4);
});

test('[executions] deleting a view asks first and sends view.delete only after the confirmation', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(page, { ...searchPages([orders(5)]), ...store.handlers });
  await chooseView(page, 'Failed orders');
  const menu = await openViews(page);
  await menu.getByRole('menuitem', { name: /Delete view/ }).click();
  const confirm = page.getByRole('dialog', {
    name: 'Delete the view Failed orders?',
  });
  await expect(confirm).toBeVisible();
  await expect(confirm.locator('code')).toHaveText('failed-orders');
  expect(store.calls.delete).toHaveLength(0);
  await confirm.getByRole('button', { name: 'Delete view' }).click();
  await expect
    .poll(() => store.calls.delete)
    .toEqual([{ namespace, name: 'failed-orders' }]);
  await expect(page.getByText('Deleted view failed-orders')).toBeVisible();
  await expect(viewsButton(page)).toHaveText('Views');
});

async function bundleOf(
  names: string[],
  project = 'orders-views',
  source = namespace,
) {
  return sealSavedViewBundle({
    version: 1,
    mode: 'saved-views',
    project,
    sourceNamespace: source,
    views: names.map((name) =>
      savedView(
        name,
        `WorkflowType = '${name}'`,
        name === 'failed-orders' ? 3600 : undefined,
      ),
    ),
  });
}

test('[executions] exporting seals the chosen views and shows the bundle with its size and checksum', async ({
  page,
}) => {
  const store = viewStore([failedOrders, slowApprovals]);
  const bundle = await bundleOf(['failed-orders']);
  await open(page, {
    ...searchPages([orders(5)]),
    ...store.handlers,
    'view.export': (input) => {
      store.calls.export.push(input);
      return { data: bundle };
    },
  });
  await moreButton(page).click();
  await page.getByRole('menuitem', { name: /Export views/ }).click();
  await expect(
    page.getByText(
      'Seals up to 100 custom views into one versioned bundle of at most 512 KiB. Built-in views are not exported.',
    ),
  ).toBeVisible();
  await dialog(page)
    .getByLabel('Project name', { exact: true })
    .fill('orders-views');
  await dialog(page).getByLabel('failed-orders', { exact: true }).check();
  await page.getByRole('button', { name: 'Seal bundle' }).click();
  await expect(page.getByText('Version 1, saved-views')).toBeVisible();
  await expect(page.getByText('1 of at most 100')).toBeVisible();
  await expect(page.getByText(/KiB of 512 KiB/)).toBeVisible();
  await expect(
    page.locator('code', { hasText: bundle.sha256 }).first(),
  ).toBeVisible();
  expect(store.calls.export).toEqual([
    { namespace, project: 'orders-views', names: ['failed-orders'] },
  ]);
});

test('[executions] an export the host refuses shows its message and nothing is shown as exported', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(page, {
    ...searchPages([orders(5)]),
    ...store.handlers,
    'view.export': () => ({
      error: {
        code: 'CONFLICT',
        message: 'Select a smaller group of views for this export.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await moreButton(page).click();
  await page.getByRole('menuitem', { name: /Export views/ }).click();
  await page.getByRole('button', { name: 'Seal bundle' }).click();
  await expect(
    page.getByText('Select a smaller group of views for this export.'),
  ).toBeVisible();
  await expect(page.getByText('Nothing was exported.')).toBeVisible();
  await expect(page.getByText('Version 1, saved-views')).toHaveCount(0);
});

test('[executions] importing verifies the checksum, sends view.import and reports copied and skipped names', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  const bundle = await bundleOf(['failed-orders', 'nightly-audit']);
  await open(page, {
    ...searchPages([orders(5)]),
    ...store.handlers,
    'view.import': (input) => {
      store.calls.import.push(input);
      return {
        data: { imported: ['nightly-audit'], skipped: ['failed-orders'] },
      };
    },
  });
  await moreButton(page).click();
  await page.getByRole('menuitem', { name: /Import views/ }).click();
  await dialog(page)
    .getByLabel('Bundle', { exact: true })
    .fill(JSON.stringify(bundle));
  await page.getByRole('button', { name: 'Import bundle' }).click();
  await expect(page.getByText('1 copied, 1 skipped')).toBeVisible();
  await expect(
    dialog(page).locator('dd code', { hasText: 'failed-orders' }),
  ).toBeVisible();
  await expect(
    page.getByText(
      'A view is skipped when the namespace already has one by that name, or the name is a built-in view.',
    ),
  ).toBeVisible();
  expect(store.calls.import).toEqual([{ namespace, bundle }]);
});

test('[executions] an edited bundle fails its checksum and nothing is sent', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  const bundle = await bundleOf(['nightly-audit']);
  await open(page, {
    ...searchPages([orders(5)]),
    ...store.handlers,
    'view.import': (input) => {
      store.calls.import.push(input);
      return { data: { imported: [], skipped: [] } };
    },
  });
  await moreButton(page).click();
  await page.getByRole('menuitem', { name: /Import views/ }).click();
  const edited = JSON.stringify(bundle).replace(
    'nightly-audit',
    'nightly-audix',
  );
  await dialog(page).getByLabel('Bundle', { exact: true }).fill(edited);
  await page.getByRole('button', { name: 'Import bundle' }).click();
  await expect(
    page.getByText(
      'The saved-view bundle is invalid or its checksum does not match.',
    ),
  ).toBeVisible();
  expect(store.calls.import).toHaveLength(0);
});

void entry;

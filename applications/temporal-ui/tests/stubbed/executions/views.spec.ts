import { expect, test } from '@playwright/test';
import { sealSavedViewBundle } from 'temporal-web';
import {
  entry,
  namespace,
  orders,
  savedView,
  searchPages,
  viewStore,
} from '../../fixtures/executions/stub-data.ts';
import { expectQuery, open, rowCount, typeQuery } from './support.ts';

const failedOrders = savedView(
  'failed-orders',
  "WorkflowType = 'order' AND ExecutionStatus = 'Failed'",
  604_800,
);
const slowApprovals = savedView(
  'slow-approvals',
  "WorkflowType = 'approval' AND ExecutionStatus = 'Running'",
);

const dialog = (page: import('@playwright/test').Page) =>
  page.getByRole('dialog');
const viewSelect = (page: import('@playwright/test').Page) =>
  page.getByLabel('View', { exact: true });

test('[executions] view.list fills the View menu with the built-in and saved views', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(page, { ...searchPages([orders(5)]), ...store.handlers });
  await expect(viewSelect(page)).toBeVisible();
  await expect(viewSelect(page).locator('option')).toHaveText([
    'No view, my own query',
    'failed-orders',
    'recent-failures, built in',
    'task-issues, built in',
  ]);
  expect(store.calls.list).toBe(1);
});

test('[executions] choosing a view runs it through view.run and shows its query and window', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(page, { ...searchPages([orders(5)]), ...store.handlers });
  await viewSelect(page).selectOption('failed-orders');
  await expect(page).toHaveURL(/[?&]view=failed-orders(&|$)/);
  await expect(rowCount(page)).toHaveCount(3);
  expect(store.calls.run[0]).toMatchObject({
    namespace,
    name: 'failed-orders',
    pageSize: 25,
  });
  await expect(page.getByText('the last 7 days')).toBeVisible();
  await expect(page.getByText(/View failed-orders runs/)).toContainText(
    "WorkflowType = 'order' AND ExecutionStatus = 'Failed'",
  );
  await expect(page.getByText(/View failed-orders runs/)).toContainText(
    /as of\s+\d{1,2}:\d{2}:\d{2}\s[AP]M\./,
  );
  // The filter holds the view's own query, so the person can read what it is.
  await expectQuery(
    page,
    "WorkflowType = 'order' AND ExecutionStatus = 'Failed'",
  );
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
  await expect(viewSelect(page)).toHaveValue('failed-orders');
  await expect(rowCount(page)).toHaveCount(3);
});

test('[executions] a built-in view cannot be changed or deleted', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(page, { ...searchPages([orders(5)]), ...store.handlers });
  await viewSelect(page).selectOption('recent-failures');
  await expect(page.getByText('Built in, read-only')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Delete view' })).toHaveCount(
    0,
  );
  // Saving over its name is refused before anything is sent.
  await page.getByRole('button', { name: 'Save as view' }).click();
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
  await typeQuery(page, "WorkflowType = 'approval'");
  await page.getByRole('button', { name: 'Save as view' }).click();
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
  // The list is read again, so the new view is in the menu.
  await expect(viewSelect(page).locator('option')).toContainText([
    'No view, my own query',
    'recent-failures, built in',
    'slow-approvals',
    'task-issues, built in',
  ]);
});

test('[executions] deleting a view asks first and sends view.delete only after the confirmation', async ({
  page,
}) => {
  const store = viewStore([failedOrders]);
  await open(page, { ...searchPages([orders(5)]), ...store.handlers });
  await viewSelect(page).selectOption('failed-orders');
  await page.getByRole('button', { name: 'Delete view' }).click();
  await expect(
    page.getByText(
      'The view failed-orders is removed. Its query is not deleted.',
    ),
  ).toBeVisible();
  await expect(
    page.getByRole('group', { name: 'Delete this view?' }).locator('code'),
  ).toHaveText('failed-orders');
  expect(store.calls.delete).toHaveLength(0);
  await page
    .getByRole('group', { name: 'Delete this view?' })
    .getByRole('button', { name: 'Delete view' })
    .click();
  await expect
    .poll(() => store.calls.delete)
    .toEqual([{ namespace, name: 'failed-orders' }]);
  await expect(page.getByText('Deleted view failed-orders.')).toBeVisible();
  await expect(viewSelect(page)).toHaveValue('');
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
  await page.getByRole('button', { name: 'Export views' }).click();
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
  await page.getByRole('button', { name: 'Export views' }).click();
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
  await page.getByRole('button', { name: 'Import views' }).click();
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
  await page.getByRole('button', { name: 'Import views' }).click();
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

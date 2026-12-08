import { expect, test, type Page } from '@playwright/test';
import {
  manifestHandler,
  manifestRevision,
  namespace,
  noManifest,
  orders,
  runIdOf,
  searchPages,
} from '../../fixtures/executions/stub-data.ts';
import { open } from './support.ts';

type StartCall = {
  namespace: string;
  workflowId: string;
  workflowType: string;
  taskQueue: string;
  requestId: string;
  arguments: unknown;
};

function startHandler(calls: StartCall[]) {
  return {
    'workflow.start': (input: unknown) => {
      const call = input as StartCall;
      calls.push(call);
      return {
        data: {
          outcome: 'accepted' as const,
          observation: {},
          execution: {
            kind: 'workflow-execution' as const,
            connectionId: 'local',
            namespace,
            workflowId: call.workflowId,
            runId: runIdOf(900),
          },
          disposition: 'started' as const,
        },
      };
    },
  };
}

const dialog = (page: Page) =>
  page.getByRole('dialog', { name: 'Start a workflow' });
async function openDialog(page: Page) {
  await page.getByRole('button', { name: 'Start workflow' }).click();
  await expect(dialog(page)).toBeVisible();
}

test('[executions] Escape returns focus to the start workflow button', async ({
  page,
}) => {
  await open(page, { ...searchPages([orders(5)]), ...manifestHandler() });
  const opener = page.getByRole('button', { name: 'Start workflow' });
  await opener.press('Enter');
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByLabel('Workflow type')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog(page)).toBeHidden();
  await expect(opener).toBeFocused();
});

test('[executions] the start form is typed from application.describe: types, queues and one field per argument', async ({
  page,
}) => {
  await open(page, { ...searchPages([orders(5)]), ...manifestHandler() });
  await openDialog(page);
  await expect(
    dialog(page).getByText(
      `Types, task queues and arguments come from the project manifest, revision ${manifestRevision}.`,
    ),
  ).toBeVisible();
  await expect(
    dialog(page).getByLabel('Workflow type').locator('option'),
  ).toHaveText(['order', 'subscription']);
  await expect(dialog(page).getByLabel('Order ID')).toBeVisible();
  await expect(dialog(page).getByLabel('Customer ID')).toBeVisible();
  await expect(dialog(page).getByLabel('Total in dollars')).toBeVisible();
  // Changing the type moves the queue to one the new type is declared on and changes the fields.
  await dialog(page).getByLabel('Workflow type').selectOption('subscription');
  await expect(
    dialog(page).getByLabel('Task queue').locator('option'),
  ).toHaveText(['billing', 'billing-eu']);
  await expect(dialog(page).getByLabel('Subscription ID')).toBeVisible();
  await expect(dialog(page).getByLabel('Order ID')).toHaveCount(0);
});

test('[executions] start arguments the manifest rejects send no request', async ({
  page,
}) => {
  const calls: StartCall[] = [];
  const stub = await open(page, {
    ...searchPages([orders(5)]),
    ...manifestHandler(),
    ...startHandler(calls),
  });
  await openDialog(page);
  await dialog(page).getByLabel('Order ID').fill('order-64');
  await dialog(page).getByLabel('Customer ID').fill('cus-2291');
  await dialog(page).getByLabel('Total in dollars').fill('lots');
  await dialog(page).getByRole('button', { name: 'Start workflow' }).click();
  await expect(
    dialog(page).getByText('Order ID must match ^ord-[0-9]+$'),
  ).toBeVisible();
  await expect(
    dialog(page).getByText('Total in dollars must be a number'),
  ).toBeVisible();
  expect(calls).toHaveLength(0);
  expect(
    stub.requests.filter((request) => request.operation === 'workflow.start'),
  ).toHaveLength(0);
});

test('[executions] a start the manifest accepts sends workflow.start and shows Start request sent with the run id not yet known', async ({
  page,
}) => {
  const calls: StartCall[] = [];
  await open(page, {
    ...searchPages([orders(5)]),
    ...manifestHandler(),
    ...startHandler(calls),
  });
  await openDialog(page);
  await dialog(page).getByLabel('Order ID').fill('ord-064');
  await dialog(page).getByLabel('Customer ID').fill('cus-2291');
  await dialog(page).getByLabel('Total in dollars').fill('412.50');
  await dialog(page).getByRole('button', { name: 'Start workflow' }).click();
  await expect(page.getByText('Start request sent')).toBeVisible();
  await expect(
    page.getByText('so its Run ID is not known yet', { exact: false }),
  ).toBeVisible();
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    namespace,
    workflowType: 'order',
    taskQueue: 'orders',
    arguments: {
      encoding: 'application',
      values: ['ord-064', 'cus-2291', 412.5],
    },
  });
  expect(calls[0]?.workflowId).toMatch(/^order-[0-9a-f]{8}$/);
  expect(calls[0]?.requestId).toMatch(/^[0-9a-f-]{36}$/);
  await expect(
    page.getByRole('link', { name: 'See it in the command journal' }),
  ).toHaveAttribute('href', '/connections/local/command-journal');
  await expect(
    page.getByRole('link', { name: 'Find it by Workflow ID' }),
  ).toHaveAttribute(
    'href',
    new RegExp(
      `executions\\?query=WorkflowId\\+%3D\\+%27${calls[0]?.workflowId}%27$`,
    ),
  );
});

test('[executions] without a manifest the form asks for plain inputs and checks only that they are present', async ({
  page,
}) => {
  const calls: StartCall[] = [];
  await open(page, {
    ...searchPages([orders(5)]),
    ...noManifest,
    ...startHandler(calls),
  });
  await openDialog(page);
  await expect(
    dialog(page).getByText(
      'No manifest is configured, so nothing here is checked before it is sent.',
    ),
  ).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Start workflow' }).click();
  await expect(dialog(page).getByText('Enter the workflow type')).toBeVisible();
  await expect(dialog(page).getByText('Enter the task queue')).toBeVisible();
  expect(calls).toHaveLength(0);
  await dialog(page).getByLabel('Workflow type').fill('reconcile');
  await dialog(page).getByLabel('Task queue').fill('orders');
  await dialog(page).getByLabel('Workflow ID').fill('reconcile-2026-11-20');
  await dialog(page)
    .getByLabel('Arguments as a JSON array')
    .fill('["2026-11-20"]');
  await dialog(page).getByRole('button', { name: 'Start workflow' }).click();
  await expect(page.getByText('Start request sent')).toBeVisible();
  expect(calls).toHaveLength(1);
  expect(calls[0]).toMatchObject({
    workflowId: 'reconcile-2026-11-20',
    workflowType: 'reconcile',
    taskQueue: 'orders',
    arguments: { encoding: 'application', values: ['2026-11-20'] },
  });
});

test('[executions] raw JSON starts without checking, behind a warning, and sends wire payloads', async ({
  page,
}) => {
  const calls: StartCall[] = [];
  await open(page, {
    ...searchPages([orders(5)]),
    ...manifestHandler(),
    ...startHandler(calls),
  });
  await openDialog(page);
  await dialog(page)
    .getByRole('button', { name: 'Start with raw JSON without checking' })
    .click();
  await expect(dialog(page).getByText('Nothing is checked')).toBeVisible();
  await dialog(page).getByLabel('Arguments as a JSON array').fill('not json');
  await dialog(page).getByRole('button', { name: 'Start workflow' }).click();
  await expect(dialog(page).getByText('That is not valid JSON')).toBeVisible();
  expect(calls).toHaveLength(0);
  await dialog(page)
    .getByLabel('Arguments as a JSON array')
    .fill('["ord-1", {"a": 1}]');
  await dialog(page).getByRole('button', { name: 'Start workflow' }).click();
  await expect(page.getByText('Start request sent')).toBeVisible();
  expect(calls).toHaveLength(1);
  const sent = calls[0]?.arguments as {
    encoding: string;
    payloads: { metadata: { encoding: string }; data: string }[];
  };
  expect(sent.encoding).toBe('wire');
  expect(
    sent.payloads.map((entry) => Buffer.from(entry.data, 'base64').toString()),
  ).toEqual(['"ord-1"', '{"a":1}']);
  expect(
    Buffer.from(sent.payloads[0]?.metadata.encoding ?? '', 'base64').toString(),
  ).toBe('json/plain');
});

test('[executions] a start the server refuses stays in the dialog with its code and message', async ({
  page,
}) => {
  await open(page, {
    ...searchPages([orders(5)]),
    ...noManifest,
    'workflow.start': () => ({
      error: {
        code: 'FORBIDDEN',
        message: 'The host refused the call.',
        retry: 'do-not-retry',
        outcome: 'not-dispatched',
      },
    }),
  });
  await openDialog(page);
  await dialog(page).getByLabel('Workflow type').fill('order');
  await dialog(page).getByLabel('Task queue').fill('orders');
  await dialog(page).getByRole('button', { name: 'Start workflow' }).click();
  await expect(
    dialog(page).getByText('The start was not accepted'),
  ).toBeVisible();
  await expect(
    dialog(page).getByText('The host refused the call.'),
  ).toBeVisible();
  await expect(
    dialog(page).locator('code[data-error-code="FORBIDDEN"]'),
  ).toHaveText('FORBIDDEN');
  await expect(page.getByText('Start request sent')).toHaveCount(0);
});

test('[executions] a start whose outcome is unknown stays held when the workflow type changes and changes back', async ({
  page,
}) => {
  const calls: StartCall[] = [];
  await open(page, {
    ...searchPages([orders(5)]),
    ...manifestHandler(),
    'workflow.start': (input: unknown) => {
      calls.push(input as StartCall);
      return {
        error: {
          code: 'UNKNOWN_OUTCOME',
          message: 'The server did not answer in time.',
          retry: 'reconcile-first',
          outcome: 'unknown',
        },
      };
    },
  });
  await openDialog(page);
  await dialog(page).getByLabel('Order ID').fill('ord-064');
  await dialog(page).getByLabel('Customer ID').fill('cus-2291');
  await dialog(page).getByLabel('Total in dollars').fill('412.50');
  const start = dialog(page).getByRole('button', { name: 'Start workflow' });
  await start.click();
  await expect(start).toBeDisabled();
  await dialog(page).getByLabel('Workflow type').selectOption('subscription');
  await dialog(page).getByLabel('Workflow type').selectOption('order');
  await expect(start).toBeDisabled();
  expect(calls).toHaveLength(1);
  // Closing and reopening the dialog keeps the hold as well.
  await dialog(page).getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog(page)).toBeHidden();
  await openDialog(page);
  await expect(
    dialog(page).getByRole('button', { name: 'Start workflow' }),
  ).toBeDisabled();
  expect(calls).toHaveLength(1);
});

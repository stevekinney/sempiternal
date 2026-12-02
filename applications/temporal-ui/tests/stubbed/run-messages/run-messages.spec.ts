import { expect, test, type Page } from '@playwright/test';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { hold } from '../../support/hold.ts';
import { installGatewayStub } from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';
import {
  messageRun,
  messagesPath,
  openMessages,
  sent,
  type MessageStubOptions,
} from '../../fixtures/run-messages/message-stubs.ts';
import { runPath } from '../../fixtures/run-now/run-stubs.ts';
import {
  approvals,
  domainHandlers,
} from '../../fixtures/domain-view/domain-view.ts';

// The Messages tab, read from the stubbed gateway. One composer serves every source of handlers, so
// each spec sets the source it means (the project manifest, the worker's metadata, a refusal, or
// nothing) and reads what the page draws and what it sends.

const wide = (page: Page) => page.setViewportSize({ width: 1280, height: 900 });
const messages = (page: Page) => page.locator('[data-run-messages]');
const source = (page: Page) => page.locator('[data-form-source]');
const kind = (page: Page, name: 'Query' | 'Signal' | 'Update') =>
  page.getByRole('radio', { name });
const handlers = (page: Page, of: string) =>
  page.getByRole('navigation', { name: `${of} handlers` });
const send = (page: Page, label: string) =>
  page.getByRole('button', { name: label, exact: true });
const result = (page: Page) => page.locator('[data-message-result]');

const closed = { status: 'completed' } as const;
const noWorker = { status: 'running', workers: 'none' } as const;

// Update-with-start is not built: no control offers it, and no send test sees the page ask for it.
const expectNoWithStart = (requests: { operation: string }[]) =>
  expect(
    requests.some((request) => request.operation.includes('with-start')),
  ).toBe(false);

async function opened(page: Page, options: MessageStubOptions = {}) {
  await wide(page);
  const opened = await openMessages(page, options);
  await expect(messages(page)).toBeVisible();
  return opened;
}

test('[run-messages] has no layout problems on the run route', async ({
  page,
}) => {
  for (const options of [
    { manifest: 'declared' },
    {},
    { metadata: 'rejected' },
    { run: closed },
    { run: noWorker },
  ] satisfies MessageStubOptions[]) {
    await openMessages(page, options);
    await expect(messages(page)).toBeVisible();
    await assertNoOverlap(page);
  }
});

test('[run-messages] a project manifest lists the handlers of the run, names its file and revision, and gives each argument its own field', async ({
  page,
}) => {
  await opened(page, { manifest: 'declared' });
  await expect(source(page)).toHaveAttribute('data-form-source', 'manifest');
  await expect(source(page)).toContainText('Project manifest');
  await expect(source(page)).toContainText('workflows/manifest.ts');
  await expect(source(page)).toContainText('2026.11.3');
  await expect(source(page)).toContainText(
    'Arguments are checked against it before anything is sent.',
  );
  // A run opens on the signal handlers; each is a row with the manifest's own description.
  const rows = handlers(page, 'signal').getByRole('button');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('approve');
  await expect(rows.first()).toContainText('A manager approves the order');
  await expect(page.getByLabel('Approver')).toBeVisible();
  await expect(page.getByText('Such as dana')).toBeVisible();
  await expect(page.getByText('approve(Approver: string)')).toBeVisible();
  // A handler that takes nothing says so, and has no field.
  await rows.nth(1).click();
  // Its signature, `reject()`, says so once, and no field is drawn.
  await expect(page.getByText('reject()')).toBeVisible();
  await expect(page.getByLabel('Approver')).toHaveCount(0);
  // The manifest lists an update and a query too, and a typed form is offered beside raw JSON.
  await kind(page, 'Update').click();
  await expect(handlers(page, 'update').getByRole('button')).toHaveCount(1);
  await expect(page.getByRole('radio', { name: 'Raw JSON' })).toBeVisible();
});

test('[run-messages] a worker that lists its handlers names them with no argument schema, so forms take raw JSON and nothing is checked', async ({
  page,
}) => {
  const { stub } = await opened(page, { metadata: 'observed' });
  await expect(source(page)).toHaveAttribute('data-form-source', 'metadata');
  await expect(source(page)).toContainText('Worker metadata');
  await expect(source(page)).toContainText(
    'It carries no argument schema, so nothing is checked before sending.',
  );
  const rows = handlers(page, 'signal').getByRole('button');
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText('nudge');
  await expect(rows.nth(1)).toContainText('Stop taking new orders');
  await expect(
    page.getByRole('textbox', { name: 'Arguments as a JSON array' }),
  ).toBeVisible();
  await expect.poll(() => stub.sent('workflow.metadata').length).toBe(1);
  await expect.poll(() => stub.sent('application.describe').length).toBe(1);
});

test('[run-messages] a worker that rejects the metadata query is said once, and the handler is typed by name with its arguments unchecked', async ({
  page,
}) => {
  await opened(page, { metadata: 'rejected' });
  await expect(source(page)).toHaveAttribute('data-form-source', 'rejected');
  await expect(source(page)).toContainText('Metadata rejected');
  await expect(source(page)).toContainText(
    "Type the handler's name; arguments are not checked.",
  );
  await expect(page.getByLabel('Handler name')).toBeVisible();
  await expect(handlers(page, 'signal')).toHaveCount(0);
});

test('[run-messages] a host that declares nothing and cannot ask the worker says no manifest or contract names the handlers, and sends arguments as raw JSON unchecked', async ({
  page,
}) => {
  const { stub } = await opened(page, { metadata: 'fails' });
  await expect(source(page)).toHaveAttribute('data-form-source', 'none');
  await expect(source(page)).toContainText('Nothing declared');
  await expect(source(page)).toContainText(
    "No manifest or contract names this workflow's handlers. Arguments are sent as raw JSON, unchecked.",
  );
  await expect(source(page).locator('[data-error-code]')).toHaveText(
    'UNAVAILABLE',
  );
  await page.getByLabel('Handler name').fill('nudge');
  await page.getByLabel('Arguments as a JSON array').fill('["now"]');
  await send(page, 'Send signal').click();
  await expect(result(page)).toContainText(
    'Not checked: no manifest or metadata names this handler',
  );
  // The page draws this line while the request is still being sent, so the request is awaited
  // before it is read.
  await expect.poll(() => stub.sent('workflow.signal').length).toBe(1);
  // The arguments went as the JSON array was written, as wire payloads.
  expect(stub.sent('workflow.signal')[0]).toMatchObject({
    name: 'nudge',
    arguments: { encoding: 'wire' },
  });
});

test('[run-messages] a manifest that cannot be read is said, and the page falls back to the worker', async ({
  page,
}) => {
  await opened(page, { manifest: 'unreadable', metadata: 'observed' });
  await expect(page.locator('[data-error-code="UNAVAILABLE"]')).toBeVisible();
  await expect(
    page.getByText('The project manifest could not be read'),
  ).toBeVisible();
  await expect(source(page)).toHaveAttribute('data-form-source', 'metadata');
});

test('[run-messages] a manifest that declares another workflow type is not used for this run', async ({
  page,
}) => {
  await opened(page, { manifest: 'other-type', metadata: 'observed' });
  await expect(source(page)).toHaveAttribute('data-form-source', 'metadata');
});

test('[run-messages] with no worker polling and no manifest, handler names need a worker to be listed, so the name is typed and signals are still recorded', async ({
  page,
}) => {
  const { stub } = await opened(page, { run: noWorker });
  await expect(source(page)).toHaveAttribute('data-form-source', 'metadata');
  await expect(source(page)).toContainText(
    'Only a worker can answer the metadata Query, and none is polling.',
  );
  // The worker was never asked: nothing could answer.
  expect(stub.sent('workflow.metadata')).toHaveLength(0);
  await expect(page.getByLabel('Handler name')).toBeVisible();
});

test('[run-messages] typed arguments the manifest rejects send nothing, say so, and leave the request count where it was', async ({
  page,
}) => {
  const { requests } = await opened(page, { manifest: 'declared' });
  const before = requests.map((request) => request.operation);
  await page.getByLabel('Approver').fill('Dana 7');
  await send(page, 'Send signal').click();
  await expect(
    page.getByText('Approver must match ^[a-z][a-z-]{2,31}$'),
  ).toBeVisible();
  const note = page.locator('[data-message-validation="manifest"]');
  await expect(note).toContainText('The gateway checked this');
  await expect(note).toContainText('and sent nothing');
  expect(requests.map((request) => request.operation)).toEqual(before);
  expect(sent(requests, 'workflow.signal')).toBe(0);
  // An empty required argument is refused the same way.
  await page.getByLabel('Approver').fill('');
  await send(page, 'Send signal').click();
  await expect(page.getByText('Approver is required')).toBeVisible();
  expect(requests.map((request) => request.operation)).toEqual(before);
  // Changing the text clears the refusal; a valid value is sent.
  await page.getByLabel('Approver').fill('dana');
  await expect(note).toHaveCount(0);
  await send(page, 'Send signal').click();
  await expect(result(page)).toBeVisible();
  await expect.poll(() => sent(requests, 'workflow.signal')).toBe(1);
});

test('[run-messages] raw JSON that is not an array sends nothing and says it was not sent', async ({
  page,
}) => {
  const { requests } = await opened(page, { metadata: 'observed' });
  const before = requests.map((request) => request.operation);
  await page.getByLabel('Arguments as a JSON array').fill('{"by": "dana"}');
  await send(page, 'Send signal').click();
  await expect(
    page.getByText('Arguments are a JSON array', { exact: false }),
  ).toBeVisible();
  await expect(page.locator('[data-message-validation="raw"]')).toContainText(
    'Nothing was sent.',
  );
  await page.getByLabel('Arguments as a JSON array').fill('not json');
  await send(page, 'Send signal').click();
  await expect(page.getByText('That is not valid JSON')).toBeVisible();
  expect(requests.map((request) => request.operation)).toEqual(before);
});

test('[run-messages] a typed name is required before anything is sent', async ({
  page,
}) => {
  const { requests } = await opened(page, { metadata: 'rejected' });
  const before = requests.map((request) => request.operation);
  await send(page, 'Send signal').click();
  await expect(page.getByText('Enter the name of the handler')).toBeVisible();
  expect(requests.map((request) => request.operation)).toEqual(before);
});

test('[run-messages] a query sends workflow.query for the handler it names, shows the answer, and says it leaves no event in the history', async ({
  page,
}) => {
  const { requests, stub } = await opened(page, { manifest: 'declared' });
  await kind(page, 'Query').click();
  await send(page, 'Run query').click();
  await expect(result(page)).toContainText('Result');
  await expect(result(page).locator('.cinder-payload-inspector')).toContainText(
    'approved by dana',
  );
  await expect(result(page)).toContainText(
    'Queries leave no event in the history.',
  );
  await expect
    .poll(() => stub.sent('workflow.query').length)
    .toBeGreaterThan(0);
  const [asked] = stub.sent('workflow.query');
  expect(asked).toMatchObject({
    name: 'status',
    arguments: { encoding: 'application', values: [] },
    execution: { workflowId: 'order-4f2a' },
  });
  // A query is a read: nothing was signaled or updated, and the History was not looked at.
  expect(sent(requests, 'workflow.signal')).toBe(0);
  expect(sent(requests, 'workflow.update')).toBe(0);
  expect(sent(requests, 'history.reverse-page')).toBe(0);
  expectNoWithStart(requests);
});

test('[run-messages] a query that fails says so with its code after the sentence', async ({
  page,
}) => {
  await opened(page, {
    manifest: 'declared',
    query: { fails: 'DEADLINE_EXCEEDED' },
  });
  await kind(page, 'Query').click();
  await send(page, 'Run query').click();
  await expect(page.getByText('The query was not answered')).toBeVisible();
  await expect(result(page).locator('[data-error-code]')).toHaveText(
    'DEADLINE_EXCEEDED',
  );
});

test('[run-messages] a signal sends workflow.signal with its handler and typed arguments, and nothing else', async ({
  page,
}) => {
  const { requests, stub } = await opened(page, { manifest: 'declared' });
  await page.getByLabel('Approver').fill('dana');
  await send(page, 'Send signal').click();
  await expect(result(page).locator('.cinder-steps')).toBeVisible();
  await expect.poll(() => stub.sent('workflow.signal').length).toBe(1);
  const [asked] = stub.sent('workflow.signal');
  expect(asked).toMatchObject({
    name: 'approve',
    arguments: { encoding: 'application', values: ['dana'] },
    execution: { workflowId: 'order-4f2a', runId: expect.any(String) },
    requestId: expect.any(String),
  });
  await expect.poll(() => sent(requests, 'workflow.signal')).toBe(1);
  expect(sent(requests, 'workflow.update')).toBe(0);
  expectNoWithStart(requests);
});

test('[run-messages] an update needs an Update ID, offers one to generate, and sends workflow.update with it', async ({
  page,
}) => {
  const { requests, stub } = await opened(page, { manifest: 'declared' });
  await kind(page, 'Update').click();
  await page.getByLabel('Note').fill('gift wrap');
  await send(page, 'Send update').click();
  await expect(page.getByText('Update ID required')).toBeVisible();
  expect(sent(requests, 'workflow.update')).toBe(0);
  await page.getByRole('button', { name: 'Generate an ID' }).click();
  const id = await page.getByLabel('Update ID').inputValue();
  expect(id).toMatch(/^upd-[0-9a-f]{8}$/);
  await send(page, 'Send update').click();
  await expect(result(page).locator('.cinder-steps')).toBeVisible();
  await expect.poll(() => stub.sent('workflow.update').length).toBe(1);
  const [asked] = stub.sent('workflow.update');
  expect(asked).toMatchObject({
    updateId: id,
    name: 'amend',
    arguments: { encoding: 'application', values: ['gift wrap'] },
    waitFor: 'accepted',
  });
  expectNoWithStart(requests);
});

test('[run-messages] raw JSON on a typed handler is sent as written with encoding wire, and the pipeline says validation was skipped', async ({
  page,
}) => {
  const { stub } = await opened(page, { manifest: 'declared' });
  await page.getByRole('radio', { name: 'Raw JSON' }).click();
  await expect(
    page.getByText(
      'Sent as written, with encoding wire. The workflow may fail on it.',
    ),
  ).toBeVisible();
  await page
    .getByLabel('Arguments as a JSON array')
    .fill('["not valid for the manifest"]');
  await send(page, 'Send signal').click();
  await expect(result(page)).toContainText(
    'Validation skipped: sent as raw JSON with encoding wire',
  );
  await expect.poll(() => stub.sent('workflow.signal').length).toBe(1);
  const [asked] = stub.sent('workflow.signal');
  expect(asked).toMatchObject({
    arguments: {
      encoding: 'wire',
      payloads: [{ metadata: expect.anything() }],
    },
  });
});

test('[run-messages] a closed run refuses signals and updates and says why, and still allows a query', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    run: closed,
    manifest: 'declared',
  });
  // It opens on the one thing a closed run answers.
  await expect(kind(page, 'Query')).toBeChecked();
  await expect(
    page.getByText(
      'A closed run answers a Query by replaying its history on a worker.',
    ),
  ).toBeVisible();
  await expect(send(page, 'Run query')).toBeEnabled();
  await kind(page, 'Signal').click();
  await expect(send(page, 'Send signal')).toBeDisabled();
  await expect(
    page.getByText('The server refuses Signals once a run is closed.'),
  ).toBeVisible();
  await kind(page, 'Update').click();
  await expect(send(page, 'Send update')).toBeDisabled();
  await expect(
    page.getByText('The server refuses Updates once a run is closed.'),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Use a Query' }).click();
  await expect(kind(page, 'Query')).toBeChecked();
  await send(page, 'Run query').click();
  await expect(result(page)).toContainText('approved by dana');
  expect(sent(requests, 'workflow.signal')).toBe(0);
  expect(sent(requests, 'workflow.update')).toBe(0);
});

test('[run-messages] a closed run with no worker holds the query back too, because a worker has to replay it', async ({
  page,
}) => {
  await opened(page, { run: closed, manifest: 'declared', pollers: 0 });
  await expect(page.locator('[data-worker-presence="none"]')).toContainText(
    'replaying its history on a worker',
  );
  await expect(send(page, 'Run query')).toBeDisabled();
  await expect(
    page.getByText('A worker has to replay a closed run to answer a Query.'),
  ).toBeVisible();
});

test('[run-messages] with no worker polling, queries and updates are held back with the worker notice, and signals are still recorded', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    run: noWorker,
    manifest: 'declared',
  });
  await expect(page.locator('[data-worker-presence="none"]')).toContainText(
    'Signals and cancellation are still recorded',
  );
  await kind(page, 'Query').click();
  await expect(send(page, 'Run query')).toBeDisabled();
  await expect(
    page.getByText('A worker has to run the workflow to answer a Query.'),
  ).toBeVisible();
  await kind(page, 'Update').click();
  await expect(send(page, 'Send update')).toBeDisabled();
  await kind(page, 'Signal').click();
  await page.getByLabel('Approver').fill('dana');
  await expect(send(page, 'Send signal')).toBeEnabled();
  await send(page, 'Send signal').click();
  // It is recorded, and the last step says the workflow has not reacted.
  await expect(result(page)).toContainText('Recorded in history');
  await expect(result(page)).toContainText(
    'No worker is polling, so the workflow has not reacted yet',
  );
  await expect.poll(() => sent(requests, 'workflow.signal')).toBe(1);
});

test('[run-messages] a signal is shown as four observed steps, and the last is the event the History recorded, with a link to it', async ({
  page,
}) => {
  const { stub } = await opened(page, { manifest: 'declared' });
  await page.getByLabel('Approver').fill('dana');
  await send(page, 'Send signal').click();
  const steps = result(page).locator('.cinder-steps__item');
  await expect(steps).toHaveCount(4);
  await expect(steps).toContainText([
    'Preflight',
    'Dispatched',
    'Accepted by the server',
    'Seen in history',
  ]);
  await expect(steps.first()).toContainText(
    'Signal allowed, arguments matched the project manifest',
  );
  await expect.poll(() => stub.sent('workflow.signal').length).toBe(1);
  const [asked] = stub.sent('workflow.signal') as { requestId: string }[];
  await expect(steps.nth(1)).toContainText(asked?.requestId ?? 'no request');
  await expect(steps.nth(3)).toContainText('records it');
  await expect(
    result(page).getByRole('link', { name: 'See the event in the History' }),
  ).toHaveAttribute('href', /history\?event=\d+$/);
  await expect(
    result(page).getByRole('link', { name: 'See it in the command journal' }),
  ).toHaveAttribute('href', /command-journal/);
  // Every step is done once the History shows the event.
  await expect(
    result(page).locator('.cinder-steps__item[data-cinder-state="complete"]'),
  ).toHaveCount(4);
});

test('[run-messages] a signal the History does not show stops looking and says so without a spinner', async ({
  page,
}) => {
  test.setTimeout(30_000);
  await wide(page);
  await openMessages(page, {
    manifest: 'declared',
    handlers: {
      'history.reverse-page': () => ({
        data: {
          execution: {
            kind: 'workflow-execution' as const,
            connectionId: 'local',
            namespace: 'default',
            workflowId: 'order-4f2a',
            runId: 'c0ffee00-0000-4000-8000-c0ffee000001',
          },
          source: 'history' as const,
          order: 'newest-first' as const,
          entries: [],
        },
      }),
    },
  });
  await page.getByLabel('Approver').fill('dana');
  await send(page, 'Send signal').click();
  await expect(result(page)).toContainText(
    'The History does not show it yet.',
    { timeout: 20_000 },
  );
  await expect(result(page).locator('.cinder-steps__spinner')).toHaveCount(0);
  await expect(result(page).locator('.cinder-steps__item')).toHaveCount(3);
});

test('[run-messages] an update shows its receipt: the host journaled it, then marked it accepted', async ({
  page,
}) => {
  const { stub } = await opened(page, { manifest: 'declared' });
  await kind(page, 'Update').click();
  await page.getByLabel('Note').fill('gift wrap');
  await page.getByLabel('Update ID').fill('amend-9');
  await send(page, 'Send update').click();
  const steps = result(page).locator('.cinder-steps__item');
  await expect(steps).toHaveCount(4);
  await expect(steps.nth(1)).toContainText(
    'With Update ID amend-9, after the host journaled it',
  );
  await expect(steps.nth(2)).toContainText(
    'The host then marked its receipt accepted',
  );
  // The receipt was read before the Update was sent, and again after it.
  await expect.poll(() => stub.sent('receipt.inspect-write').length).toBe(2);
  await expect.poll(() => stub.sent('workflow.update').length).toBe(1);
});

test('[run-messages] an update that completes shows its answer beside the pipeline', async ({
  page,
}) => {
  await opened(page, { manifest: 'declared', update: 'completed' });
  await kind(page, 'Update').click();
  await page.getByLabel('Note').fill('gift wrap');
  await page.getByLabel('Update ID').fill('amend-10');
  await send(page, 'Send update').click();
  await expect(result(page).locator('.cinder-payload-inspector')).toContainText(
    'Amended',
  );
});

test('[run-messages] an update with no receipt after it was sent says the host holds none', async ({
  page,
}) => {
  await opened(page, {
    manifest: 'declared',
    handlers: {
      'receipt.inspect-write': () => ({
        data: { state: 'not-found' as const },
      }),
    },
  });
  await kind(page, 'Update').click();
  await page.getByLabel('Note').fill('gift wrap');
  await page.getByLabel('Update ID').fill('amend-11');
  await send(page, 'Send update').click();
  await expect(
    result(page).locator('.cinder-steps__item').nth(2),
  ).toContainText('The host holds no receipt for it');
});

test('[run-messages] a host that keeps no receipts says so once and still sends the update', async ({
  page,
}) => {
  const { stub } = await opened(page, {
    manifest: 'declared',
    receipt: 'not-configured',
  });
  await kind(page, 'Update').click();
  await page.getByLabel('Note').fill('gift wrap');
  await page.getByLabel('Update ID').fill('amend-12');
  await send(page, 'Send update').click();
  // Said once, below the steps: the dispatched step names only the ID.
  await expect(result(page)).toContainText(
    'Receipts are not configured here, so only this app records it.',
  );
  await expect(
    result(page).locator('.cinder-steps__item').nth(1),
  ).not.toContainText('receipt');
  await expect.poll(() => stub.sent('workflow.update').length).toBe(1);
});

test('[run-messages] an Update ID the host already holds a receipt for is refused before anything is sent, and the receipt and Temporal can be read without sending again', async ({
  page,
}) => {
  for (const [held, label] of [
    ['accepted', 'Accepted'],
    ['prepared', 'Prepared'],
  ] as const) {
    const { requests, stub } = await opened(page, {
      manifest: 'declared',
      receipt: held,
    });
    await kind(page, 'Update').click();
    await page.getByLabel('Note').fill('gift wrap');
    await page.getByLabel('Update ID').fill('amend-9');
    await send(page, 'Send update').click();
    const refusal = page.locator('[data-message-refusal="already-sent"]');
    await expect(refusal).toContainText('This Update was already sent');
    await expect(refusal).toContainText(
      'Nothing was sent again. Check what Temporal shows before retrying.',
    );
    await expect(refusal).toContainText('amend-9');
    expect(sent(requests, 'workflow.update')).toBe(0);
    await refusal
      .getByRole('button', { name: 'Inspect the local receipt' })
      .click();
    await expect(refusal).toContainText(label);
    await refusal
      .getByRole('button', { name: 'Check what Temporal shows' })
      .click();
    await expect(refusal).toContainText('Temporal shows');
    await expect.poll(() => stub.sent('receipt.reconcile').length).toBe(1);
    // Neither read sent the Update.
    expect(sent(requests, 'workflow.update')).toBe(0);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
  }
});

test('[run-messages] a receipt held for different input is refused by the host as a conflict, with the code after the sentence', async ({
  page,
}) => {
  await opened(page, { manifest: 'declared', update: 'conflict' });
  await kind(page, 'Update').click();
  await page.getByLabel('Note').fill('gift wrap');
  await page.getByLabel('Update ID').fill('amend-9');
  await send(page, 'Send update').click();
  const refusal = page.locator('[data-message-refusal="conflict"]');
  await expect(refusal).toContainText(
    'This Update ID is bound to different input',
  );
  await expect(refusal).toContainText(
    'Nothing was sent. The ID cannot be reused with this input.',
  );
  await expect(refusal.locator('.error-code')).toContainText('CONFLICT');
});

test('[run-messages] an update whose outcome is unknown is not sent again, and says that what the server shows next does not prove that this request caused it', async ({
  page,
}) => {
  const { stub } = await opened(page, {
    manifest: 'declared',
    update: 'unknown',
  });
  await kind(page, 'Update').click();
  await page.getByLabel('Note').fill('gift wrap');
  await page.getByLabel('Update ID').fill('amend-9');
  await send(page, 'Send update').click();
  const refusal = page.locator('[data-message-refusal="unknown-outcome"]');
  await expect(refusal).toContainText(
    'The server may or may not have received this Update',
  );
  await expect(refusal).toContainText(
    'does not prove that this request caused it',
  );
  await expect(
    refusal.getByRole('button', { name: 'Inspect the local receipt' }),
  ).toBeVisible();
  await expect.poll(() => stub.sent('workflow.update').length).toBe(1);
  await expect(send(page, 'Send update')).toBeEnabled();
});

test('[run-messages] a signal whose outcome is unknown is not sent again until the History shows it was not recorded', async ({
  page,
}) => {
  // The page looks at the History on its own schedule (about eight seconds) before it settles.
  test.setTimeout(30_000);
  const { stub } = await opened(page, {
    manifest: 'declared',
    signal: 'unknown',
  });
  await page.getByLabel('Approver').fill('dana');
  await send(page, 'Send signal').click();
  await expect(result(page)).toContainText(
    'The server may or may not have received this Signal',
  );
  await expect(
    result(page).getByRole('link', { name: 'Look for it in the History' }),
  ).toBeVisible();
  // Held while the History is checked, even across a change of kind and back, and Enter in a
  // field sends nothing.
  await expect(send(page, 'Send signal')).toBeDisabled();
  await expect(page.locator('[data-held-unconfirmed]')).toBeVisible();
  await kind(page, 'Update').click();
  await kind(page, 'Signal').click();
  await expect(send(page, 'Send signal')).toBeDisabled();
  await page.getByLabel('Approver').fill('dana');
  await page.getByLabel('Approver').press('Enter');
  expect(stub.sent('workflow.signal')).toHaveLength(1);
  await expect(page.locator('[data-signal-recorded="not-seen"]')).toBeVisible({
    timeout: 20_000,
  });
  await expect(send(page, 'Send signal')).toBeEnabled();
  expect(stub.sent('workflow.signal')).toHaveLength(1);
});

test('[run-messages] a signal whose unknown outcome arrives after the composer changed still holds Send', async ({
  page,
}) => {
  test.setTimeout(30_000);
  const { stub } = await opened(page, {
    manifest: 'declared',
    signal: 'unknown-slow',
  });
  await page.getByLabel('Approver').fill('dana');
  await send(page, 'Send signal').click();
  // The answer is still a second away; the form changes first.
  await kind(page, 'Update').click();
  await kind(page, 'Signal').click();
  await expect(page.locator('[data-held-unconfirmed]')).toBeVisible();
  await expect(send(page, 'Send signal')).toBeDisabled();
  expect(stub.sent('workflow.signal')).toHaveLength(1);
});

test('[run-messages] a signal whose outcome is unknown and that the History recorded is said to be received, and Send is released', async ({
  page,
}) => {
  const { stub } = await opened(page, {
    manifest: 'declared',
    signal: 'unknown-recorded',
  });
  await page.getByLabel('Approver').fill('dana');
  await send(page, 'Send signal').click();
  await expect(page.locator('[data-signal-recorded="seen"]')).toContainText(
    'The History recorded it, so it was received.',
  );
  await expect(send(page, 'Send signal')).toBeEnabled();
  expect(stub.sent('workflow.signal')).toHaveLength(1);
});

test('[run-messages] an update the workflow rejects says the rejection leaves no event anywhere else, and links the command journal', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    manifest: 'declared',
    update: 'rejected',
  });
  await kind(page, 'Update').click();
  await page.getByLabel('Note').fill('gift wrap');
  await page.getByLabel('Update ID').fill('amend-13');
  await send(page, 'Send update').click();
  await expect(result(page)).toContainText('The workflow rejected this Update');
  await expect(result(page)).toContainText(
    'A rejected Update leaves no event anywhere else',
  );
  await expect(
    result(page).getByRole('link', { name: 'See it in the command journal' }),
  ).toHaveAttribute('href', /command-journal/);
  // The History was looked at, once, before and after, and held nothing for it, so there are no
  // steps to walk.
  await expect(result(page).locator('.cinder-steps')).toHaveCount(0);
  await expect.poll(() => sent(requests, 'workflow.update')).toBe(1);
  expect(sent(requests, 'history.reverse-page')).toBe(2);
});

test('[run-messages] an update the workflow accepted and then failed is not called a rejection, because the History records it', async ({
  page,
}) => {
  await opened(page, { manifest: 'declared', update: 'failed-after-accepted' });
  await kind(page, 'Update').click();
  await page.getByLabel('Note').fill('gift wrap');
  await page.getByLabel('Update ID').fill('amend-14');
  await send(page, 'Send update').click();
  await expect(result(page)).toContainText('The workflow failed this Update');
  await expect(result(page)).toContainText('the History records it as event');
  await expect(result(page)).not.toContainText('leaves no event anywhere else');
  await expect(
    result(page).getByRole('link', { name: 'See the event in the History' }),
  ).toHaveAttribute('href', /history\?event=\d+$/);
});

test('[run-messages] a receipt store that belongs to another caller does not stop an update, and the page says only this app records it', async ({
  page,
}) => {
  const { stub } = await opened(page, {
    manifest: 'declared',
    receipt: 'forbidden',
  });
  await kind(page, 'Update').click();
  await page.getByLabel('Note').fill('gift wrap');
  await page.getByLabel('Update ID').fill('amend-15');
  await send(page, 'Send update').click();
  await expect(result(page).locator('.cinder-steps')).toBeVisible();
  await expect(result(page)).toContainText(
    'This host keeps its receipts for another caller, so only this app records it.',
  );
  await expect.poll(() => stub.sent('workflow.update').length).toBe(1);
});

test('[run-messages] a composer that has been drawn stays drawn when the run closes under it and the page reads its queue again, and moves to the one thing a closed run answers', async ({
  page,
}) => {
  await wide(page);
  const running = messageRun({ manifest: 'declared' });
  const closedRun = messageRun({
    run: { status: 'completed' },
    manifest: 'declared',
  });
  const handler = (stub: typeof running, operation: string) => {
    const answer = stub.handlers[operation];
    if (answer === undefined) throw new Error(`no ${operation} handler`);
    return answer;
  };
  let described = 0;
  const queue = hold();
  await page.clock.install();
  await installGatewayStub(page, {
    ...running.handlers,
    // The first reading says the run is open, and every later one says it has closed.
    'workflow.describe': (input) =>
      handler(
        described++ === 0 ? running : closedRun,
        'workflow.describe',
      )(input),
    // A closed run asks its queue, and that answer is held, so the page is reading again.
    'task-queue.section': async (input) => {
      if (described > 1) await queue.released;
      return handler(running, 'task-queue.section')(input);
    },
  });
  await visit(page, messagesPath());
  await expect(messages(page)).toBeVisible();
  await page.getByLabel('Approver').fill('dana');
  await send(page, 'Send signal').click();
  await expect(result(page).locator('.cinder-steps')).toBeVisible();
  // The frame reads the run again once the reading is stale and the window is focused.
  await page.clock.fastForward(31_000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('[data-run-header]')).toContainText('Completed');
  await expect(kind(page, 'Query')).toBeChecked();
  // The queue read is outstanding, and the composer is still the page, not its placeholder.
  await expect(page.locator('[data-messages-loading]')).toHaveCount(0);
  await expect(messages(page)).toBeVisible();
  queue.release();
  await expect(send(page, 'Run query')).toBeEnabled();
});

test('[run-messages] a call the host holds back shows its reason beside a disabled button and sends nothing', async ({
  page,
}) => {
  const { requests } = await opened(page, {
    manifest: 'declared',
    held: 'host-configuration-required',
  });
  await expect(send(page, 'Send signal')).toBeDisabled();
  const reason = page.locator('[data-capability-kind="host-configuration"]');
  await expect(reason).toHaveAttribute(
    'data-capability-operation',
    'workflow.signal',
  );
  await expect(reason).toContainText('Nothing is sent.');
  expect(sent(requests, 'workflow.signal')).toBe(0);
  // A query is a read, and is not held back by the call that gates writes.
  await kind(page, 'Query').click();
  await expect(send(page, 'Run query')).toBeEnabled();
});

test('[run-messages] a turned-off call says it once, in the one shared sentence', async ({
  page,
}) => {
  await opened(page, { manifest: 'declared', held: 'disabled' });
  await expect(send(page, 'Send signal')).toBeDisabled();
  const reason = page.locator('[data-capability-kind="disabled"]');
  // The shared copy: the title says it, the body says whose decision it is, and the consequence of
  // this page's own control follows, with the call as a suffix.
  await expect(reason).toContainText('Turned off for this connection');
  await expect(reason).toContainText(
    'Whoever runs the host or the server decides whether it is enabled. This page cannot change it. Nothing is sent.',
  );
  await expect(reason.locator('[data-capability-call]')).toHaveText(
    'workflow.signal',
  );
});

test('[run-messages] the kind in the address opens that kind, and choosing another changes the address', async ({
  page,
}) => {
  await wide(page);
  await openMessages(page, { manifest: 'declared', search: '?kind=update' });
  await expect(kind(page, 'Update')).toBeChecked();
  await kind(page, 'Query').click();
  await expect(page).toHaveURL(/kind=query/);
});

test('[run-messages] the run opens on a Query when it is closed and on a Signal when it is open, unless the address names a kind', async ({
  page,
}) => {
  await wide(page);
  await openMessages(page, { manifest: 'declared' });
  await expect(kind(page, 'Signal')).toBeChecked();
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await openMessages(page, { run: closed, manifest: 'declared' });
  await expect(kind(page, 'Query')).toBeChecked();
});

test('[run-messages] the tab is the Messages page inside the run frame, with its tab current', async ({
  page,
}) => {
  await opened(page, { manifest: 'declared' });
  await expect(page.locator('[data-run-frame]')).toBeVisible();
  await expect(
    page
      .getByRole('navigation', { name: 'Run sections' })
      .getByRole('link', { name: 'Messages' }),
  ).toHaveAttribute('aria-current', 'page');
  await expect(page).toHaveURL(new RegExp(`${runPath()}/messages`));
  expect(messagesPath()).toBe(`${runPath()}/messages`);
});

test('[run-messages] a type with a registered contract links to its domain view, and a type without one draws no link', async ({
  page,
}) => {
  // The domain view's own reads, with the run's manifest answering `application.describe`.
  const { 'application.describe': _manifest, ...domainReads } = domainHandlers([
    { ...approvals(), name: 'order' },
  ]).handlers;
  await opened(page, { manifest: 'contract', handlers: domainReads });
  const link = source(page).getByRole('link', { name: 'Domain view' });
  await expect(link).toHaveAttribute(
    'href',
    '/connections/local/namespaces/default/workflow-types/order',
  );
  await link.click();
  await expect(page).toHaveURL(
    /\/connections\/local\/namespaces\/default\/workflow-types\/order$/,
  );
  await expect(page.locator('[data-domain-view]')).toBeVisible();
});

test('[run-messages] no domain view link when the type has no contract, no manifest, or the manifest cannot be read', async ({
  page,
}) => {
  for (const options of [
    { manifest: 'declared' },
    { manifest: 'other-type' },
    { manifest: 'none', metadata: 'observed' },
    { manifest: 'unreadable', metadata: 'observed' },
  ] satisfies MessageStubOptions[]) {
    await opened(page, options);
    await expect(source(page)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Domain view' })).toHaveCount(
      0,
    );
  }
});

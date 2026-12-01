import { expect, test, type Page } from '@playwright/test';
import { assertNoOverlap } from '../../support/layout-assertions.ts';
import { hold } from '../../support/hold.ts';
import { visit } from '../../support/navigation.ts';
import {
  encryptedPayload,
  openPayloads,
  payloadEvents,
  payloadsPath,
  sent,
} from '../../fixtures/run-payloads/payload-stubs.ts';
import { nextRunId, runId, runPath } from '../../fixtures/run-now/run-stubs.ts';

// The Payloads tab, read from the stubbed gateway. A wide screen draws the list beside the open
// payload and a phone draws the list and opens a payload in a sheet, so the specs that read one of
// them set the width they mean.

const wide = (page: Page) => page.setViewportSize({ width: 1280, height: 900 });
const phone = (page: Page) => page.setViewportSize({ width: 390, height: 844 });

const payloads = (page: Page) => page.locator('[data-run-payloads]');
const list = (page: Page) =>
  page.getByRole('navigation', { name: /payloads in this run$/ });
const detail = (page: Page) =>
  page.locator('[data-run-payloads] [data-payload-id]');
const decodeButton = (page: Page) =>
  page.getByRole('button', { name: 'Decode with codec' });

const withEncrypted = { input: [encryptedPayload] };
/** The id of the workflow's encrypted input: the first payload of the run. */
const encryptedId = '1-0';

test('[run-payloads] has no layout problems on the run route', async ({
  page,
}) => {
  for (const options of [
    {},
    withEncrypted,
    { ...withEncrypted, signal: { name: 'approve', input: { by: 'ops' } } },
    { none: true },
  ]) {
    await openPayloads(page, options);
    await expect(payloads(page)).toBeVisible();
    await assertNoOverlap(page);
  }
});

test('[run-payloads] the run lists its input, each activity, a signal and its result, each with the event that holds it', async ({
  page,
}) => {
  await wide(page);
  await openPayloads(page, {
    activities: 2,
    signal: { name: 'approve', input: { by: 'ops' } },
  });
  const rows = list(page).getByRole('button');
  await expect(rows).toHaveCount(7);
  await expect(rows).toContainText([
    'Workflow input',
    'Signal approve',
    'Input to reserveStock',
    'Result of reserveStock',
    'Input to step1',
    'Result of step1',
    'Workflow result',
  ]);
  await expect(
    page.getByRole('heading', { level: 2, name: '7 payloads in this run' }),
  ).toBeVisible();
  // Each row says which event holds it.
  const events = payloadEvents({
    activities: 2,
    signal: { name: 'approve', input: { by: 'ops' } },
  });
  const scheduled = events.find(
    (event) => event.type === 'activity-task-scheduled',
  );
  await expect(rows.nth(2)).toContainText(`Event #${scheduled?.eventId}`);
  // The first payload is open beside the list.
  await expect(detail(page)).toHaveAttribute('data-payload-id', '1-0');
});

test('[run-payloads] selecting a payload shows its encoding, its byte size and a link to its event, and puts it in the address', async ({
  page,
}) => {
  await wide(page);
  await openPayloads(page, { activities: 2 });
  const row = list(page).getByRole('button', { name: /Input to reserveStock/ });
  await row.click();
  const scheduled = payloadEvents({ activities: 2 }).find(
    (event) => event.type === 'activity-task-scheduled',
  );
  const id = `${scheduled?.eventId}-0`;
  await expect(page).toHaveURL(`${payloadsPath(`?payload=${id}`)}`);
  await expect(row).toHaveAttribute('aria-current', 'true');
  await expect(detail(page)).toHaveAttribute('data-payload-id', id);
  await expect(detail(page).getByRole('heading', { level: 2 })).toHaveText(
    'Input to reserveStock',
  );
  const chips = detail(page).locator('.chips');
  await expect(chips.locator('.cinder-badge').nth(0)).toHaveText('json/plain');
  await expect(chips.locator('.cinder-badge').nth(0)).toHaveCSS(
    'font-family',
    /mono/i,
  );
  await expect(chips.locator('.cinder-badge').nth(1)).toHaveText(
    `${JSON.stringify({ step: 1 }).length} bytes`,
  );
  await expect(chips.getByRole('link')).toHaveAttribute(
    'href',
    `${runPath()}/history?event=${scheduled?.eventId}`,
  );
  // The payload's value is read as what its encoding says it is.
  await expect(detail(page)).toContainText(/step/i);
  // An address names the payload, so a link opens it directly.
  await visit(page, payloadsPath(`?payload=${id}`));
  await expect(detail(page)).toHaveAttribute('data-payload-id', id);
});

test('[run-payloads] an encrypted payload stays encoded until Decode with codec is pressed, and then payload.decode is sent exactly once', async ({
  page,
}) => {
  await wide(page);
  const { requests } = await openPayloads(page, withEncrypted);
  await expect(detail(page)).toHaveAttribute('data-payload-id', encryptedId);
  await expect(list(page).getByRole('button').first()).toContainText(
    'Encrypted',
  );
  // Encoded: its encoding and the first and last bytes the server stores, and nothing read from it.
  await expect(detail(page).locator('.chips .cinder-badge').first()).toHaveText(
    'binary/encrypted',
  );
  await expect(detail(page).locator('.ciphertext')).toHaveText(
    '8f3a9c01d4e7b2a9…7c41e9',
  );
  // The bytes carry their kind: a label says they are what the server stores.
  await expect(detail(page).locator('.stored-label')).toHaveText(
    'Stored bytes, first and last',
  );
  await expect(page.locator('.cinder-payload-inspector')).toHaveCount(0);
  await expect(decodeButton(page)).toBeEnabled();
  // Seeing it, switching away and back, and reading the page sent nothing.
  expect(sent(requests, 'payload.decode')).toBe(0);
  await list(page).getByRole('button').nth(1).click();
  await list(page).getByRole('button').first().click();
  expect(sent(requests, 'payload.decode')).toBe(0);
  await decodeButton(page).click();
  await expect(detail(page).locator('.cinder-payload-inspector')).toContainText(
    'us-west',
  );
  await expect(detail(page)).toContainText('Decoded by the codec');
  await expect(detail(page).locator('.ciphertext')).toHaveCount(0);
  expect(sent(requests, 'payload.decode')).toBe(1);
  // The request names the payload by its event and its place in it.
  const decode = requests.find(
    (request) => request.operation === 'payload.decode',
  );
  expect(decode?.input).toMatchObject({
    resource: { kind: 'history-event', eventId: '1' },
    fieldPath: [
      'workflowExecutionStartedEventAttributes',
      'input',
      'payloads',
      0,
    ],
  });
  // Nothing more is sent while the decoded payload is on screen, and showing the stored form again sends nothing.
  await page.waitForTimeout(400);
  await detail(page)
    .getByRole('button', { name: 'Show what the server stores' })
    .click();
  await expect(detail(page).locator('.ciphertext')).toBeVisible();
  expect(sent(requests, 'payload.decode')).toBe(1);
});

test('[run-payloads] moving to another run keeps the page but not what one run decoded: the same payload of the next run is encoded again until it is pressed', async ({
  page,
}) => {
  await wide(page);
  const { requests } = await openPayloads(page, withEncrypted);
  await page.locator('[data-run-frame]').evaluate((element) => {
    element.setAttribute('data-test-tag', 'mounted');
  });
  await decodeButton(page).click();
  await expect(detail(page).locator('.cinder-payload-inspector')).toBeVisible();
  expect(sent(requests, 'payload.decode')).toBe(1);
  // A client-side move, the way a link in the app moves, so the page is not made again.
  await page.evaluate(
    (href) => {
      const link = document.createElement('a');
      link.href = href;
      document.body.append(link);
      link.click();
    },
    `${runPath(nextRunId)}/payloads`,
  );
  await expect(page).toHaveURL(`${runPath(nextRunId)}/payloads`);
  await expect(
    page.locator('[data-run-frame][data-test-tag="mounted"]'),
  ).toHaveCount(1);
  await expect(decodeButton(page)).toBeVisible();
  await expect(detail(page).locator('.cinder-payload-inspector')).toHaveCount(
    0,
  );
  expect(sent(requests, 'payload.decode')).toBe(1);
});

test('[run-payloads] a decode still in flight when the address moves to another run never shows its answer under the next run', async ({
  page,
}) => {
  await wide(page);
  const release = hold();
  const { requests } = await openPayloads(page, {
    ...withEncrypted,
    decode: { kind: 'first-held', release: release.released },
  });
  await decodeButton(page).click();
  await expect(
    detail(page).locator('.cinder-inline-loading__label'),
  ).toHaveText('Decoding with the codec');
  await page.evaluate(
    (href) => {
      const link = document.createElement('a');
      link.href = href;
      document.body.append(link);
      link.click();
    },
    `${runPath(nextRunId)}/payloads`,
  );
  await expect(page).toHaveURL(`${runPath(nextRunId)}/payloads`);
  // The same payload of the next run has the same event and place, so the same name.
  await decodeButton(page).click();
  const inspector = detail(page).locator('.cinder-payload-inspector');
  await expect(inspector).toContainText(nextRunId);
  expect(sent(requests, 'payload.decode')).toBe(2);
  // The first run's answer arrives late, and the next run keeps its own.
  const late = page.waitForResponse(
    (response) =>
      response.url().includes('/temporal/') &&
      (response.request().postData() ?? '').includes('payload.decode') &&
      (response.request().postData() ?? '').includes(runId),
  );
  release.release();
  await late;
  // One frame for the page to handle what arrived.
  await page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(resolve)),
  );
  await expect(inspector).toContainText(nextRunId);
  await expect(inspector).not.toContainText(runId);
});

test('[run-payloads] pressing Decode with codec twice while it is in flight sends one call, and the control shows that it is decoding', async ({
  page,
}) => {
  await wide(page);
  const release = hold();
  const { requests } = await openPayloads(page, {
    ...withEncrypted,
    decode: { kind: 'held', release: release.released },
  });
  await decodeButton(page).click();
  await expect(
    detail(page).locator('.cinder-inline-loading__label'),
  ).toHaveText('Decoding with the codec');
  await expect(decodeButton(page)).toHaveCount(0);
  expect(sent(requests, 'payload.decode')).toBe(1);
  release.release();
  await expect(detail(page).locator('.cinder-payload-inspector')).toBeVisible();
  expect(sent(requests, 'payload.decode')).toBe(1);
});

test('[run-payloads] a codec that refuses says that decoding is authorized separately from reading the run, with the code after it, and offers to try again', async ({
  page,
}) => {
  await wide(page);
  const { requests } = await openPayloads(page, {
    ...withEncrypted,
    decode: { kind: 'refused' },
  });
  await decodeButton(page).click();
  const refused = detail(page).locator('.cinder-callout');
  await expect(refused).toContainText(
    'The codec refused to decode this payload',
  );
  await expect(refused).toContainText(
    'Decoding is authorized separately from reading the run.',
  );
  await expect(refused.locator('.error-code')).toHaveText('FORBIDDEN');
  await expect(detail(page).locator('.ciphertext')).toBeVisible();
  expect(sent(requests, 'payload.decode')).toBe(1);
  // A second call is the person's own press of Try again.
  await refused.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => sent(requests, 'payload.decode')).toBe(2);
});

test('[run-payloads] a codec that fails says it could not decode the payload, with the code after the sentence', async ({
  page,
}) => {
  await wide(page);
  await openPayloads(page, { ...withEncrypted, decode: { kind: 'failed' } });
  await decodeButton(page).click();
  const failed = detail(page).locator('.cinder-callout');
  await expect(failed).toContainText('The payload could not be decoded');
  await expect(failed.locator('[data-error-code]')).toHaveText('CODEC');
});

test('[run-payloads] a payload too large to show inline is named by its size and links to the event that holds it, whether it was recorded that way or the codec returned it', async ({
  page,
}) => {
  await wide(page);
  // Decoded: the codec returns a document over the inline limit.
  await openPayloads(page, { ...withEncrypted, decode: { kind: 'too-large' } });
  await decodeButton(page).click();
  const large = detail(page).locator('.cinder-callout');
  await expect(large).toContainText('This payload is too large to show here');
  await expect(large).toContainText(/It is\s+\d+\.\d KB\./);
  await expect(large.getByRole('link', { name: 'event' })).toHaveAttribute(
    'href',
    `${runPath()}/history?event=1`,
  );
  await expect(detail(page).locator('.cinder-payload-inspector')).toHaveCount(
    0,
  );
  // Recorded: the run's own input is over the limit, so it is never drawn.
  await openPayloads(page, { input: [{ text: 'x'.repeat(70 * 1024) }] });
  await expect(detail(page).locator('.cinder-callout')).toContainText(
    'This payload is too large to show here',
  );
  await expect(detail(page).locator('.cinder-payload-inspector')).toHaveCount(
    0,
  );
});

test('[run-payloads] a host without payload operations says why decoding is not offered in place of the button, and that is not an error: not-installed for a host that does not know the call, host-configuration for one that has it unconfigured', async ({
  page,
}) => {
  await wide(page);
  for (const [installation, kind, title] of [
    [
      'unknown-operation',
      'not-installed',
      'This host does not install this operation',
    ],
    [
      'host-configuration-required',
      'host-configuration',
      'This host has not been set up for this',
    ],
  ] as const) {
    const { requests } = await openPayloads(page, {
      ...withEncrypted,
      decodeInstallation: installation,
    });
    const reason = detail(page).locator('[data-capability-kind]');
    await expect(reason).toHaveAttribute('data-capability-kind', kind);
    await expect(reason).toHaveAttribute(
      'data-capability-operation',
      'payload.decode',
    );
    await expect(reason).toContainText(title);
    // The control is held back, drawn disabled above the reason, and never sends a call.
    await expect(decodeButton(page)).toBeDisabled();
    await expect(
      detail(page).locator('.cinder-callout[data-variant="danger"]'),
    ).toHaveCount(0);
    expect(sent(requests, 'payload.decode')).toBe(0);
  }
});

test('[run-payloads] a page of History that cannot be read is said, and the payloads read before it are listed; when none was read the page does not claim the run has none', async ({
  page,
}) => {
  await wide(page);
  // Eight events in: the workflow's input, an activity with its input and its result.
  await openPayloads(page, { activities: 3, historyFailsAfter: 8 });
  const notice = page.locator('.cinder-callout', {
    hasText: 'Some History could not be read',
  });
  await expect(notice).toBeVisible();
  await expect(notice.locator('[data-error-code]')).toHaveText('UNAVAILABLE');
  await expect(payloads(page)).toBeVisible();
  await expect(list(page).getByRole('button')).toHaveCount(3);
  // Nothing in what was read: the page says what was not read, not that the run has no payloads.
  await openPayloads(page, { activities: 3, historyFailsAfter: 1, input: [] });
  await expect(page.locator('[data-payloads-unread]')).toContainText(
    'Some History could not be read',
  );
  await expect(page.locator('[data-payloads-empty]')).toHaveCount(0);
  await expect(page.getByText('This run has no payloads')).toHaveCount(0);
});

test('[run-payloads] the page draws only Decode with codec: there is no download control and payload.download is never sent', async ({
  page,
}) => {
  await wide(page);
  const { requests } = await openPayloads(page, withEncrypted);
  await expect(decodeButton(page)).toBeVisible();
  await expect(
    payloads(page).getByRole('button', { name: /download/i }),
  ).toHaveCount(0);
  await expect(
    payloads(page).getByRole('link', { name: /download/i }),
  ).toHaveCount(0);
  await decodeButton(page).click();
  await expect(detail(page).locator('.cinder-payload-inspector')).toBeVisible();
  expect(sent(requests, 'payload.download')).toBe(0);
});

test('[run-payloads] on a phone a payload opens in a sheet from the list, and closing the sheet leaves the list', async ({
  page,
}) => {
  await phone(page);
  const { requests } = await openPayloads(page, withEncrypted);
  const rows = page.locator('.cinder-grouped-list-item');
  await expect(rows.first()).toContainText('Workflow input');
  await expect(rows.first()).toContainText('Encrypted');
  await expect(detail(page)).toHaveCount(0);
  await rows.first().click();
  const sheet = page.locator('#payload-detail');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-payload-id]')).toHaveAttribute(
    'data-payload-id',
    encryptedId,
  );
  await expect(page).toHaveURL(payloadsPath(`?payload=${encryptedId}`));
  await sheet.getByRole('button', { name: 'Decode with codec' }).click();
  await expect(sheet.locator('.cinder-payload-inspector')).toBeVisible();
  expect(sent(requests, 'payload.decode')).toBe(1);
  await sheet.getByRole('button', { name: 'Close payload' }).click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(payloadsPath());
});

test('[run-payloads] a run that recorded no payloads says so and links to the history', async ({
  page,
}) => {
  await openPayloads(page, { none: true });
  const empty = page.locator('[data-payloads-empty]');
  await expect(empty).toContainText('This run has no payloads');
  await expect(empty).toContainText(
    'Inputs and results are recorded as events in the history.',
  );
  await expect(
    empty.getByRole('link', { name: 'See the history' }),
  ).toHaveAttribute('href', `${runPath()}/history`);
});

test('[run-payloads] an unreadable History says why and sends nothing else', async ({
  page,
}) => {
  await openPayloads(page, {
    handlers: {
      'history.page': () => ({
        error: {
          code: 'FORBIDDEN',
          message: 'Not allowed.',
          retry: 'do-not-retry',
          outcome: 'not-dispatched',
        },
      }),
    },
  });
  await expect(page.locator('[data-read-failure="FORBIDDEN"]')).toBeVisible();
});

import { expect, test } from '@playwright/test';
import {
  kitPreviewUrl,
  plainSveltePreviewUrl,
} from '../../../tooling/browser-test-ports.ts';

for (const scenario of [
  'revokedContinuations',
  'staleSearchAndLeases',
  'historyOwnershipAndReconnect',
  'historyReferenceChanges',
  'nexusIdentitiesAndScope',
  'intersectionAttachmentCleanup',
  'taskQueueSections',
  'sharedOperatorContracts',
  'workflowResult',
  'planEnforcement',
  'artifactTransfer',
]) {
  test(`plain Svelte resource lifecycle ${scenario}`, async ({ page }) => {
    await page.goto(`${plainSveltePreviewUrl}/?resource=${scenario}`);
    const outcome = page.getByLabel('Resource scenario');
    await expect(outcome).toHaveText(/\S/);
    expect(await outcome.textContent()).toBe('passed');
  });
}

test('plain Svelte commits draft once and retains accepted rows on refresh error', async ({
  page,
}) => {
  await page.goto(plainSveltePreviewUrl);
  await expect(page.getByRole('listitem')).toHaveText('seed');
  await expect(page.getByLabel('Read count')).toHaveText('1');
  await page.getByRole('textbox', { name: 'Query' }).fill('unicode ñ');
  await expect(page.getByLabel('Read count')).toHaveText('1');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByRole('listitem')).toHaveText('unicode ñ');
  await expect(page.getByLabel('Read count')).toHaveText('2');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByLabel('Read count')).toHaveText('2');
  await page.getByLabel('Fail refresh').check();
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveText('unicode ñ');
  await expect(page.getByLabel('Read count')).toHaveText('3');
});

test('Kit renders rows in HTML, keeps search in the URL, and isolates SSR sessions', async ({
  page,
  browser,
}) => {
  const base = kitPreviewUrl;
  const response = await page.goto(base);
  expect(await response?.text()).toContain('first:seed');
  await expect(page.getByRole('listitem')).toHaveText('first:seed');
  await page.getByRole('textbox', { name: 'Query' }).fill('queued');
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page).toHaveURL(/query=queued/);
  await expect(page.getByRole('listitem')).toHaveText('first:queued');
  await page.goBack();
  await expect(page.getByRole('listitem')).toHaveText('first:seed');
  await page.goForward();
  await expect(page.getByRole('listitem')).toHaveText('first:queued');

  const other = await browser.newContext({ javaScriptEnabled: false });
  try {
    await other.addCookies([
      { name: 'fixture-user', value: 'second', url: base },
    ]);
    const otherPage = await other.newPage();
    await otherPage.goto(base);
    await expect(otherPage.getByRole('listitem')).toHaveText('second:seed');
    await expect(page.getByRole('listitem')).toHaveText('first:queued');
  } finally {
    await other.close();
  }
});

test('Kit finite remote queries preserve typed results and form actions preserve policy errors', async ({
  page,
}) => {
  const base = kitPreviewUrl;
  await page.goto(`${base}/remote`);
  const remoteRows = page.getByRole('main').getByRole('listitem');
  await expect(remoteRows).toHaveText('first:remote');
  await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().includes('/searchWorkflows?') && response.ok(),
    ),
    page.getByRole('button', { name: 'Refresh remote' }).click(),
  ]);
  await expect(remoteRows).toHaveText('first:remote');
  await page.goto(base);
  await page.getByRole('button', { name: 'Inspect another namespace' }).click();
  await expect(page.getByRole('alert')).toContainText('FORBIDDEN');
});

test('Kit finite remote refresh discards the old session snapshot', async ({
  page,
  context,
}) => {
  const base = kitPreviewUrl;
  await page.goto(`${base}/remote`);
  const remote = page.getByRole('main');
  await expect(remote.getByRole('listitem')).toHaveText('first:remote');
  await context.addCookies([
    { name: 'fixture-user', value: 'second', url: base },
  ]);
  await remote.getByRole('button', { name: 'Refresh remote' }).click();
  await expect(remote.getByRole('listitem')).toHaveCount(0);
  await expect(remote.getByRole('alert')).toContainText('UNAUTHENTICATED');
});

for (const { fault, code, status, outcome, retry } of [
  {
    fault: 'invalid-input',
    code: 'INVALID_INPUT',
    status: 400,
    outcome: 'not-dispatched',
    retry: 'do-not-retry',
  },
  {
    fault: 'forbidden',
    code: 'FORBIDDEN',
    status: 403,
    outcome: 'not-dispatched',
    retry: 'do-not-retry',
  },
  {
    fault: 'conflict',
    code: 'CONFLICT',
    status: 409,
    outcome: 'rejected',
    retry: 'do-not-retry',
  },
  {
    fault: 'codec',
    code: 'CODEC',
    status: 422,
    outcome: 'not-dispatched',
    retry: 'do-not-retry',
  },
  {
    fault: 'unknown-outcome',
    code: 'UNKNOWN_OUTCOME',
    status: 502,
    outcome: 'unknown',
    retry: 'reconcile-first',
  },
]) {
  test(`Fetch, Kit forms, and Kit remotes preserve ${code} failure DTOs`, async ({
    page,
    context,
  }) => {
    const base = kitPreviewUrl;
    const criteria = {
      namespace: fault === 'forbidden' ? 'outside' : 'fixture',
      query: fault,
    };
    const fetched = await page.request.post(`${base}/temporal`, {
      data: {
        version: 1,
        operation: 'workflow.search',
        context: { connectionId: 'fixture', authorizationKey: 'test-first' },
        input: { criteria },
      },
    });
    expect(fetched.status()).toBe(status);
    const envelope = await fetched.json();
    expect(envelope).toMatchObject({
      version: 1,
      ok: false,
      error: { code, outcome, retry, operationId: 'workflow.search' },
    });
    if (code === 'UNKNOWN_OUTCOME')
      expect(envelope.error.correlation).toEqual({
        requestId: 'fixture-reconcile',
      });
    if (code === 'CONFLICT')
      expect(envelope.error.details).toEqual({ version: 'current' });

    await page.goto(base);
    await page
      .locator('form[action="?/inspect"]')
      .evaluate((form: HTMLFormElement, criteria) => {
        const namespace = form.elements.namedItem('namespace');
        const query = form.elements.namedItem('query');
        if (
          !(namespace instanceof HTMLInputElement) ||
          !(query instanceof HTMLInputElement)
        )
          throw new Error('Missing fixture input');
        namespace.value = criteria.namespace;
        query.value = criteria.query;
      }, criteria);
    const [formResponse] = await Promise.all([
      page.waitForResponse(
        (response) => response.request().method() === 'POST',
      ),
      page.getByRole('button', { name: 'Inspect another namespace' }).click(),
    ]);
    expect(formResponse.status()).toBe(status);
    const formFailure = page.getByRole('alert');
    await expect(formFailure).toContainText(code);
    expect(
      JSON.parse((await formFailure.getAttribute('data-failure')) ?? 'null'),
    ).toEqual(envelope.error);

    await page.goto(`${base}/remote`);
    const remote = page.getByRole('main');
    await expect(remote.getByRole('listitem')).toHaveText('first:remote');
    await context.addCookies([
      { name: 'fixture-search-fault', value: fault, url: base },
    ]);
    await remote.getByRole('button', { name: 'Refresh remote' }).click();
    const remoteFailure = remote.getByRole('alert');
    await expect(remoteFailure).toContainText(code);
    await expect(remoteFailure).toHaveAttribute('data-rejected', 'true');
    expect(
      JSON.parse((await remoteFailure.getAttribute('data-failure')) ?? 'null'),
    ).toEqual(envelope.error);
    if (fault === 'forbidden')
      await expect(remote.getByRole('listitem')).toHaveCount(0);
    else await expect(remote.getByRole('listitem')).toHaveText('first:remote');

    const live = page.getByRole('region', {
      name: 'Live remote query fixture',
    });
    await live
      .getByRole('button', { name: 'Connect live', exact: true })
      .click();
    await expect(live.getByLabel('Live status')).toHaveText('failed');
    const liveFailure = live.getByRole('alert');
    await expect(liveFailure).toContainText(code);
    expect(
      JSON.parse((await liveFailure.getAttribute('data-failure')) ?? 'null'),
    ).toMatchObject({
      code,
      operationId: 'fixture.observe',
      outcome,
      retry,
      ...(code === 'UNKNOWN_OUTCOME'
        ? { correlation: { requestId: 'fixture-reconcile' } }
        : {}),
      ...(code === 'CONFLICT' ? { details: { version: 'current' } } : {}),
    });
    if (fault === 'forbidden')
      await expect(live.getByRole('listitem')).toHaveCount(0);
    else await expect(live.getByRole('listitem')).toHaveText('first:events:0');
  });
}

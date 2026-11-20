import { expect, test } from '@playwright/test';

for (const scenario of [
  'revokedContinuations',
  'staleSearchAndLeases',
  'historyOwnershipAndReconnect',
  'historyReferenceChanges',
]) {
  test(`plain Svelte resource lifecycle ${scenario}`, async ({ page }) => {
    await page.goto(`http://127.0.0.1:4173/?resource=${scenario}`);
    const outcome = page.getByLabel('Resource scenario');
    await expect(outcome).toHaveText(/\S/);
    expect(await outcome.textContent()).toBe('passed');
  });
}

test('plain Svelte commits draft once and retains accepted rows on refresh error', async ({
  page,
}) => {
  await page.goto('http://127.0.0.1:4173');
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
  const base = 'http://127.0.0.1:4174';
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
  const base = 'http://127.0.0.1:4174';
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

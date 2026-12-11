import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';
import { browserTestPort } from '../../../tooling/browser-test-ports.ts';

async function expectCompleted(page: Page) {
  await expect(page.getByRole('status')).toHaveText(
    /Running the example Workflow|Workflow completed/,
  );
  await expect(page.getByText('Hello from Temporal.')).toBeVisible();
}

test('runs a real Workflow in the browser, reads History, and resets its cluster', async ({
  page,
  context,
  baseURL,
}) => {
  const requests: URL[] = [];
  const compressed = /\/engine\/temporal\.(br|gz)$/;
  await context.route('**/*', (route) => {
    const url = new URL(route.request().url());
    requests.push(url);
    return url.origin === baseURL ? route.continue() : route.abort();
  });

  await page.goto('/');
  const run = page.getByRole('button', { name: 'Run Example' });
  const inspect = page.getByRole('button', { name: 'Inspect History' });
  const reset = page.getByRole('button', { name: 'Reset' });
  await expect(run).toBeEnabled();
  await expect(inspect).toBeDisabled();
  expect(requests.some((url) => compressed.test(url.pathname))).toBe(false);

  const download = page.waitForResponse((response) =>
    compressed.test(new URL(response.url()).pathname),
  );
  const workerStarted = page.waitForEvent('worker');
  await run.click();
  const worker = await workerStarted;
  const asset = await download;
  expect(asset.ok()).toBe(true);
  expect(await asset.finished()).toBeNull();
  await expectCompleted(page);
  const identifiers = page.locator('dl code');
  const firstRun = await identifiers.nth(1).textContent();
  expect(firstRun).toMatch(/^[0-9a-f-]{36}$/);

  const history = page.getByRole('list', { name: 'Workflow events' });
  await expect(history).toHaveCount(0);
  await inspect.click();
  await expect(history.getByRole('listitem').first()).toContainText(
    'Workflow Execution Started',
  );
  await expect(history.getByText('Timer Fired', { exact: true })).toBeVisible();
  await history.getByText('Timer Fired', { exact: true }).click();
  await expect(history.getByText(/"timerFiredEventAttributes"/)).toBeVisible();
  await expect(
    history.getByText('Activity Task Completed', { exact: true }),
  ).toBeVisible();
  await expect(history.getByRole('listitem').last()).toContainText(
    'Workflow Execution Completed',
  );

  const workerStopped = worker.waitForEvent('close');
  await reset.click();
  await workerStopped;
  await expect(page.getByText('Hello from Temporal.')).toHaveCount(0);
  await expect(history).toHaveCount(0);
  await expect(inspect).toBeDisabled();
  await run.click();
  await expectCompleted(page);
  await expect(identifiers.nth(1)).not.toHaveText(firstRun ?? '');
  await inspect.click();
  await expect(history.getByRole('listitem').first()).toContainText(
    'Workflow Execution Started',
  );

  expect(
    requests.every(
      (url) => url.origin === baseURL && !url.pathname.startsWith('/api/'),
    ),
  ).toBe(true);
  expect(
    requests.some((url) => url.pathname.endsWith('/engine/temporal.wasm')),
  ).toBe(false);
});

test('loads compressed assets from a host that serves unchanged files', async ({
  page,
}) => {
  const downloaded: string[] = [];
  page.on('request', (request) => {
    const name = new URL(request.url()).pathname.split('/').at(-1);
    if (name === 'temporal.br' || name === 'temporal.gz') downloaded.push(name);
  });
  await page.goto(`http://127.0.0.1:${browserTestPort(4177)}/`);
  const supportsBrotli = await page.evaluate(() => {
    try {
      new DecompressionStream('brotli' as CompressionFormat);
      return true;
    } catch {
      return false;
    }
  });
  const engine = page.waitForResponse((response) =>
    response.url().endsWith(supportsBrotli ? '/temporal.br' : '/temporal.gz'),
  );
  await page.getByRole('button', { name: 'Run Example' }).click();
  const asset = await engine;
  expect(asset.headers()['content-encoding']).toBeUndefined();
  expect(await asset.finished()).toBeNull();
  await expectCompleted(page);
  expect(downloaded).toEqual(
    supportsBrotli ? ['temporal.br'] : ['temporal.br', 'temporal.gz'],
  );
});

test('reset during download clears the pending run', async ({
  page,
  context,
}) => {
  const observed = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  await context.route(/\/engine\/temporal\.(br|gz)$/, async (route) => {
    observed.resolve();
    await release.promise;
    await route.abort().catch(() => {});
  });
  await page.goto('/');
  await page.getByRole('button', { name: 'Run Example' }).click();
  try {
    await observed.promise;
    await expect(page.getByText('Loading the Temporal engine…')).toBeVisible();
    await page.getByRole('button', { name: 'Reset' }).click();
    await expect(page.getByText('Ready to run')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);
  } finally {
    release.resolve();
  }
});

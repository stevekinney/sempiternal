import { expect, test } from '@playwright/test';
import { kitPreviewUrl } from '../../../tooling/browser-test-ports.ts';

test('Kit live queries seed once, fold ordered windows, and resume from the accepted offset', async ({
  page,
}) => {
  const base = kitPreviewUrl;
  const remoteRequests: string[] = [];
  page.on('request', (request) => {
    if (request.url().includes('/_app/remote/'))
      remoteRequests.push(request.url());
  });

  const hydrationRequested = Promise.withResolvers<void>();
  const releaseHydration = Promise.withResolvers<void>();
  await page.route('**/_app/immutable/entry/start.*.js', async (route) => {
    hydrationRequested.resolve();
    await releaseHydration.promise;
    await route.continue();
  });

  const inspectControl = page.getByRole('button', {
    name: 'Inspect live fixture',
  });
  try {
    const response = await page.goto(`${base}/remote`, { waitUntil: 'commit' });
    const html = await response?.text();
    expect(html).toContain('<li>first:events:0</li>');
    expect(html).toContain('<li>first:remote</li>');
    await hydrationRequested.promise;
    await expect(inspectControl).toBeDisabled();
  } finally {
    releaseHydration.resolve();
  }
  const rows = page.getByLabel('Live entries').getByRole('listitem');
  const status = page.getByLabel('Live status');
  const offset = page.getByLabel('Next offset');
  const starts = page.getByLabel('Live server starts');
  const closed = page.getByLabel('Live server closes');
  const inspect = () => inspectControl.click();

  await inspect();
  await expect(rows).toHaveText(['first:events:0']);
  await expect(status).toHaveText('idle');
  await expect(offset).toHaveText('1');
  await expect(starts).toHaveText('seed:0');
  await expect(closed).toHaveText('seed:0');
  expect(remoteRequests).toHaveLength(0);

  await page.getByRole('button', { name: 'Connect live', exact: true }).click();
  await expect(status).toHaveText('ended');
  await expect(rows).toHaveText([
    'first:events:1',
    'first:events:2',
    'first:events:3',
    'first:events:4',
  ]);
  await expect(offset).toHaveText('5');
  await inspect();
  await expect(starts).toHaveText('seed:0, events:1, events:4');
  await expect(closed).toHaveText('seed:0, events:1, events:4');

  await page.getByRole('button', { name: 'Reconnect live' }).click();
  await expect(offset).toHaveText('6');
  await expect(rows).toHaveText([
    'first:events:2',
    'first:events:3',
    'first:events:4',
    'first:events:5',
  ]);
  await inspect();
  await expect(starts).toHaveText('seed:0, events:1, events:4, events:5');
  await expect(closed).toHaveText('seed:0, events:1, events:4, events:5');
});

test('Kit live queries preserve a cursor on gaps and retire observations after scope changes', async ({
  page,
  context,
}) => {
  const base = kitPreviewUrl;
  await page.goto(`${base}/remote`);
  const rows = page.getByLabel('Live entries').getByRole('listitem');
  const status = page.getByLabel('Live status');
  const button = (name: string) =>
    page.getByRole('button', { name, exact: true });

  await button('Select gap query').click();
  await expect(rows).toHaveCount(0);
  await button('Connect live').click();
  await expect(status).toHaveText('failed');
  await expect(page.getByRole('alert')).toContainText('INVALID_RESPONSE');
  await expect(rows).toHaveText(['first:gap:0']);
  await expect(page.getByLabel('Next offset')).toHaveText('1');

  await button('Reconnect live').click();
  await expect(status).toHaveText('ended');
  await expect(rows).toHaveText(['first:gap:0', 'first:gap:1']);

  await button('Select held query').click();
  await button('Connect live').click();
  await expect(rows).toHaveText(['first:held:0']);
  await expect(page.getByLabel('Live connection')).toHaveText('connected');

  await context.addCookies([
    { name: 'fixture-user', value: 'second', url: base },
  ]);
  await button('Reconnect live').click();
  await expect(status).toHaveText('failed');
  await expect(page.getByRole('alert')).toContainText('FORBIDDEN');
  await expect(rows).toHaveCount(0);

  await button('Use second session').click();
  await expect(status).toHaveText('idle');
  await button('Connect live').click();
  await expect(rows).toHaveText(['second:held:0']);
  await button('Disconnect live').click();
  await expect(status).toHaveText('idle');
  await expect
    .poll(async () => {
      await button('Inspect live fixture').click();
      return page.getByLabel('Live server closes').textContent();
    })
    .toBe('seed:0, gap:0, gap:1, held:0, held:0');
  await expect(rows).toHaveText(['second:held:0']);

  await button('Connect live').click();
  await expect(rows).toHaveText(['second:held:0', 'second:held:1']);
  await button('Select gap query').click();
  await expect(status).toHaveText('idle');
  await expect(rows).toHaveCount(0);
  await button('Select held query').click();
  await button('Connect live').click();
  await expect(rows).toHaveText(['second:held:0']);
  const [diagnosticRequest] = await Promise.all([
    page.waitForRequest((request) =>
      request.url().includes('/remote?fixture='),
    ),
    button('Inspect live fixture').click(),
  ]);
  await page.getByRole('link', { name: 'Back to workflow search' }).click();
  await expect(page).toHaveURL(`${base}/`);
  await expect
    .poll(async () => {
      const response = await page.request.get(diagnosticRequest.url(), {
        headers: { accept: 'application/json' },
      });
      expect(response.ok()).toBe(true);
      const diagnostics: { closes: string[] } = await response.json();
      return diagnostics.closes;
    })
    .toEqual([
      'seed:0',
      'gap:0',
      'gap:1',
      'held:0',
      'held:0',
      'held:1',
      'held:0',
    ]);
});

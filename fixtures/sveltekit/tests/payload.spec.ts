import { expect, test } from '@playwright/test';
import { kitPreviewUrl } from '../../../tooling/browser-test-ports.ts';

test('Kit hydrates a browser-only codec from raw SSR data and leases one request across both consumers', async ({
  page,
}) => {
  const base = kitPreviewUrl;
  const original = Buffer.from('fixture ciphertext').toString('base64');
  const release = Promise.withResolvers<void>();
  const calls: {
    headers: Record<string, string>;
    method: string;
    body: unknown;
  }[] = [];
  await page
    .context()
    .addCookies([{ name: 'fixture-user', value: 'second', url: base }]);
  await page.route('**/fixture-codec/decode', async (route) => {
    const request = route.request();
    calls.push({
      headers: await request.allHeaders(),
      method: request.method(),
      body: request.postDataJSON(),
    });
    await release.promise;
    await route.fulfill({
      json: {
        payloads: [
          {
            metadata: {
              encoding: Buffer.from('json/plain').toString('base64'),
            },
            data: Buffer.from(JSON.stringify('decoded by codec')).toString(
              'base64',
            ),
          },
        ],
      },
    });
  });
  await page.route('**/replacement-codec/decode', (route) =>
    route.fulfill({ status: 401 }),
  );

  try {
    const response = await page.goto(`${base}/payload`);
    const html = await response?.text();
    expect(response?.status()).toBe(200);
    expect(html).toContain(original);
    expect(html).toContain('unknown');
    expect(html).not.toContain('decoded by codec');
    await expect.poll(() => calls.length).toBe(1);
    expect(calls[0]).toMatchObject({
      method: 'POST',
      headers: {
        'x-namespace': 'fixture',
        'x-fixture-codec': 'browser-decoder',
      },
      body: {
        payloads: [
          {
            metadata: {
              encoding: Buffer.from('fixture/encrypted').toString('base64'),
            },
            data: original,
          },
        ],
      },
    });
    expect(calls[0]?.headers.cookie).toBeUndefined();
    await expect(page.getByLabel('First decoded payload')).toHaveText(
      'unknown',
    );
    await expect(page.getByLabel('Second original payload')).toHaveText(
      original,
    );
    await page.getByRole('button', { name: 'Remove first consumer' }).click();
    await expect(
      page.getByRole('region', { name: 'First consumer' }),
    ).toHaveCount(0);
    release.resolve();
    await expect(page.getByLabel('Second decoded payload')).toHaveText(
      'decoded by codec',
    );
    await expect(page.getByLabel('Second original payload')).toHaveText(
      original,
    );
    expect(calls).toHaveLength(1);

    await page.getByRole('button', { name: 'Replace codec' }).click();
    await expect(page.getByRole('alert')).toHaveText('UNAUTHENTICATED');
    await expect(page.getByLabel('Second decoded payload')).toHaveText(
      'unavailable',
    );
    await expect(page.getByLabel('Second original payload')).toHaveText(
      original,
    );
  } finally {
    release.resolve();
  }
});

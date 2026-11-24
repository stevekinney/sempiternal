import { expect, test } from '@playwright/test';
import { installConnectionsStub } from '../../fixtures/connections/stub.ts';
import { visit } from '../../support/navigation.ts';

// The stub profile names two connections, so the root has nothing to ask a server: it goes to the
// chooser. The rules that need one connection are covered by the rule tests under `test/root` and
// by the live spec, which has exactly one connection.
test('[root] anything else shows the connection chooser: two connections redirect to /connections', async ({
  page,
}) => {
  const { requests } = await installConnectionsStub(page, {});
  const response = await visit(page, '/');
  expect(response?.url()).toMatch(/\/connections$/);
  expect(new URL(page.url()).pathname).toBe('/connections');
  await expect(
    page.getByRole('heading', { level: 1, name: 'Connections' }),
  ).toBeVisible();
  void requests;
});

test('[root] Not applicable under local trust: the signed-out rule never sends anyone to a sign-in path', async ({
  page,
}) => {
  await installConnectionsStub(page, {});
  await visit(page, '/');
  expect(new URL(page.url()).pathname).not.toMatch(/sign-?in|login|auth/);
  // With no sign-in to complete, the first request is already served.
  expect((await page.request.get('/')).status()).toBe(200);
});

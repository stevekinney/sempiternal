import { expect, test } from '@playwright/test';
import {
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';

test('a stubbed gateway answers the namespace list the page reads, with typed envelopes', async ({
  page,
}) => {
  const stub = await installGatewayStub(
    page,
    namespaceListHandler(['default', 'orders']),
  );
  await page.goto('/connections/local/namespaces');
  await expect
    .poll(() => stub.requests.map((request) => request.operation))
    .toContain('namespace.list');
  expect(stub.requests[0]?.context.connectionId).toBe('local');
});

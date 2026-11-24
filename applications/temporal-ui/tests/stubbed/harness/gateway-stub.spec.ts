import { expect, test } from '@playwright/test';
import {
  capabilityHandler,
  installGatewayStub,
  namespaceListHandler,
} from '../../support/gateway-stub.ts';
import { visit } from '../../support/navigation.ts';

test('a stubbed gateway answers the namespace list the page reads, with typed envelopes', async ({
  page,
}) => {
  const stub = await installGatewayStub(page, {
    ...namespaceListHandler(['default', 'orders']),
    'connection.capabilities': capabilityHandler('direct'),
  });
  await visit(page, '/connections/local/namespaces');
  await expect
    .poll(() => stub.requests.map((request) => request.operation))
    .toContain('namespace.list');
  expect(stub.requests[0]?.context.connectionId).toBe('local');
});

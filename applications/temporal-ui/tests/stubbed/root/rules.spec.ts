import { expect, test } from '@playwright/test';
import { rootRedirectTarget } from '../../../src/routes/root-redirect.ts';

test('[root] one connection and one namespace goes straight to that namespace', async () => {
  expect(
    await rootRedirectTarget({
      connectionIds: ['local'],
      listNamespaces: () => Promise.resolve(['default']),
      rememberedNamespace: () => undefined,
    }),
  ).toBe('/connections/local/namespaces/default');
});

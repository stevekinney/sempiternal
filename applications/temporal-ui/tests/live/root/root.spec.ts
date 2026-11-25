import { expect, test } from '@playwright/test';
import { readLiveState } from '../../../../../tooling/temporal-ui-live-state.ts';
import { visit } from '../../support/navigation.ts';

// The live profile names exactly one connection, `live`, and the seeded server has the namespace
// `default`, the seeded fixture's own namespace, which the setup records in the live state, and
// Temporal's own `temporal-system`, so the root has a real list to decide from.
test('[root] one connection with several namespaces, which shows its namespaces', async ({
  page,
}) => {
  await visit(page, '/');
  expect(new URL(page.url()).pathname).toBe('/connections/live/namespaces');
});

test('[root] a remembered namespace that still exists and still allows you in goes straight there', async ({
  page,
  context,
  baseURL,
}) => {
  const { namespace } = readLiveState().fixture;
  await context.addCookies([
    {
      name: 'temporal-ui-last-namespace.live',
      value: namespace,
      url: baseURL ?? '',
    },
  ]);
  await visit(page, '/');
  expect(new URL(page.url()).pathname).toBe(
    `/connections/live/namespaces/${encodeURIComponent(namespace)}`,
  );
});

test('[root] a remembered namespace that is gone falls through to the connection namespaces and never to an error', async ({
  page,
  context,
  baseURL,
}) => {
  await context.addCookies([
    {
      name: 'temporal-ui-last-namespace.live',
      value: 'deleted-long-ago',
      url: baseURL ?? '',
    },
  ]);
  const response = await visit(page, '/');
  expect(response?.status()).toBe(200);
  expect(new URL(page.url()).pathname).toBe('/connections/live/namespaces');
});

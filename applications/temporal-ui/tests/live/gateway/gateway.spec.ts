import { expect, test } from '@playwright/test';
import { visit } from '../../support/navigation.ts';

// Request only: this proves the gateway mount, the session and local trust against a real, seeded
// Temporal server. The page is loaded first because the layout issues the session cookie.
test('[gateway] workflow.count through the gateway mount returns a success envelope with a numeric count', async ({
  page,
  request,
  baseURL,
}) => {
  await visit(page, '/connections');
  const cookies = await page.context().cookies();
  const session = cookies.find(
    (cookie) => cookie.name === 'temporal-ui-session',
  );
  expect(
    session,
    'the layout should have issued a session cookie',
  ).toBeDefined();
  const response = await request.post('/temporal/live', {
    headers: {
      origin: baseURL ?? '',
      cookie: `${session?.name}=${session?.value}`,
    },
    data: {
      version: 1,
      operation: 'workflow.count',
      context: { connectionId: 'live', authorizationKey: session?.value },
      input: { criteria: { namespace: 'default', query: '' } },
    },
  });
  expect(response.status()).toBe(200);
  const envelope = (await response.json()) as {
    ok: boolean;
    data: { count: string };
  };
  expect(envelope.ok).toBe(true);
  expect(envelope.data.count).toMatch(/^\d+$/);
});

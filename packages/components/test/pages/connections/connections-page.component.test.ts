import { expect, test } from 'vitest';
import { page } from 'vitest/browser';
import { render } from 'vitest-browser-svelte';
import type { OperationTransport } from 'sempiternal-web';
import type { PageLinks } from '../../../src/generated/links.js';
import type { ConnectionProfile } from '../../../src/pages/connections/types.js';
import ConnectionsHost from './fixtures/connections-host.svelte';

const profile = (
  id: string,
  extra: Partial<ConnectionProfile> = {},
): ConnectionProfile => ({
  id,
  address: `${id}.example:7233`,
  namespace: 'default',
  tls: false,
  ...extra,
});

const pass = (message: string) => ({ status: 'pass', message });
const healthy = {
  ok: true,
  checks: {
    connectivity: pass('Reached the address.'),
    tls: { status: 'skip', message: 'TLS is disabled for this connection.' },
    auth: pass('Authenticated.'),
    namespace: pass('Read the namespace.'),
    codec: { status: 'skip', message: 'No Codec Server configured.' },
  },
};

type Answers = Record<string, { namespaces: string[] }>;

// Answers each read from what the test says one connection holds, and records which operations
// were asked of which connection.
function transports(answers: Answers, options: { delayMs?: number } = {}) {
  const asked: { connectionId: string; operation: string }[] = [];
  const transportFor = (connectionId: string) =>
    ({
      context: { connectionId, authorizationKey: 'key' },
      async execute(
        operation: { descriptor: { id: string } },
        _input: unknown,
        init?: { signal?: AbortSignal },
      ) {
        const operationId = operation.descriptor.id;
        asked.push({ connectionId, operation: operationId });
        // A real transport takes time and abandons a read whose signal was aborted.
        if (
          options.delayMs !== undefined &&
          operationId !== 'connection.doctor'
        ) {
          await new Promise((resolve) => setTimeout(resolve, options.delayMs));
          if (init?.signal?.aborted) throw new Error('The read was aborted.');
        }
        switch (operationId) {
          case 'connection.doctor':
            return healthy;
          case 'server.health':
            return { status: 'serving', statusCode: 1 };
          case 'server.system-info':
            return {
              serverVersion: '1.2.3',
              capabilities: { state: 'unreported' },
              observation: {},
            };
          case 'server.cluster-info':
            return { serverVersion: '1.2.3' };
          case 'namespace.list':
            return {
              entries: (answers[connectionId]?.namespaces ?? []).map(
                (name) => ({
                  namespaceInfo: {
                    id: name,
                    name,
                    description: '',
                    ownerEmail: '',
                    state: 'registered',
                    stateCode: 1,
                  },
                }),
              ),
              observation: {},
            };
          case 'connection.capabilities':
            return { observedAt: 0, checks: [] };
          default:
            throw new Error(`Unexpected read ${operationId}`);
        }
      },
    }) as unknown as OperationTransport;
  return { asked, transportFor };
}

const links: PageLinks = {
  namespaces: ({ connectionId }) => `/c/${connectionId}/namespaces`,
  attention: ({ connectionId, namespace }) =>
    `/c/${connectionId}/n/${namespace}`,
};

test('the page asks only the six reads it names, each of the connection it is about', async () => {
  const { asked, transportFor } = transports({
    local: { namespaces: ['default'] },
    staging: { namespaces: ['orders'] },
  });
  await render(ConnectionsHost, {
    profiles: [profile('local'), profile('staging')],
    transportFor,
    links,
  });
  await expect.element(page.getByText('1 namespace').first()).toBeVisible();
  expect(new Set(asked.map((entry) => entry.operation))).toEqual(
    new Set([
      'connection.doctor',
      'connection.capabilities',
      'namespace.list',
      'server.health',
      'server.system-info',
      'server.cluster-info',
    ]),
  );
  // The capability table is only for the scoped connection.
  expect(
    asked
      .filter((entry) => entry.operation === 'connection.capabilities')
      .map((entry) => entry.connectionId),
  ).toEqual(['local']);
});

test('reads that wait for the doctor are not abandoned when the doctor answers', async () => {
  const { transportFor } = transports(
    { local: { namespaces: ['default', 'orders'] } },
    { delayMs: 30 },
  );
  await render(ConnectionsHost, {
    profiles: [profile('local')],
    transportFor,
    links,
  });
  const servers = page.getByRole('table', { name: 'Servers' });
  await expect.element(servers.getByText('1.2.3')).toBeVisible();
  // A server's namespaces are a count that links to its Namespaces page, never the list itself.
  const count = servers.getByRole('link', { name: '2 namespaces' });
  await expect.element(count).toBeVisible();
  expect((count.element() as HTMLAnchorElement).getAttribute('href')).toBe(
    '/c/local/namespaces',
  );
  expect(servers.element().textContent).not.toContain('orders');
});

test('the recent namespaces are the connection’s own list, and two different lists show different names', async () => {
  const first = transports({ local: { namespaces: ['alpha', 'beta'] } });
  const screen = await render(ConnectionsHost, {
    profiles: [profile('local', { rememberedNamespace: 'beta' })],
    transportFor: first.transportFor,
    links,
  });
  const recent = page.getByRole('region', { name: 'Recent namespaces' });
  const rows = recent.getByRole('link');
  await expect.element(rows.first()).toHaveAttribute('href', '/c/local/n/beta');
  await expect.element(rows.nth(1)).toHaveAttribute('href', '/c/local/n/alpha');
  await screen.unmount();

  const second = transports({ local: { namespaces: ['ledger'] } });
  await render(ConnectionsHost, {
    profiles: [profile('local')],
    transportFor: second.transportFor,
    links,
  });
  await expect
    .element(recent.getByRole('link').first())
    .toHaveAttribute('href', '/c/local/n/ledger');
  expect(document.body.textContent).not.toContain('alpha');
  expect(document.body.textContent).not.toContain('beta');
});

test('a namespace name is plain text when the host offers no link to its page', async () => {
  const { transportFor } = transports({ local: { namespaces: ['solo'] } });
  await render(ConnectionsHost, {
    profiles: [profile('local')],
    transportFor,
  });
  const recent = page.getByRole('region', { name: 'Recent namespaces' });
  await expect.element(recent.getByText('solo')).toBeVisible();
  expect(recent.getByRole('link').elements()).toHaveLength(0);
});

test('a profile shows the credential path it names and the page never has a file’s contents to show', async () => {
  const { transportFor } = transports({ local: { namespaces: [] } });
  await render(ConnectionsHost, {
    profiles: [
      profile('local', {
        tls: true,
        tlsCaPath: '/etc/temporal/ca.pem',
        credential: { kind: 'Bearer token file', path: '/secrets/token' },
      }),
    ],
    transportFor,
    links,
  });
  await page.getByText('local: every check passed').click();
  await page
    .getByText('Profile local: address, TLS, codec and credential')
    .click();
  await expect
    .element(
      page.getByText(
        'Bearer token file, /secrets/token. Only the path is shown',
      ),
    )
    .toBeVisible();
  await expect.element(page.getByText('/etc/temporal/ca.pem')).toBeVisible();
});

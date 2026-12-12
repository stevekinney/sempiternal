import type { OperationExecutor } from 'sempiternal-web/server';
import { expect, test, vi } from 'vitest';
import { callBearer } from '../../src/lib/server/oidc/call-bearer.js';
import { connectionWith, registryFor } from './support.js';

// The root redirect lists namespaces through the gateway on the server. With sign-in configured,
// that lookup must carry the signed-in session's bearer as the browser's gateway calls do, or a
// Temporal frontend that requires the token refuses it and the redirect falls back to the chooser.

const bearers: (string | undefined)[] = [];
const executor = {
  descriptor: () => ({ behavior: 'read' }),
  execute: async () => {
    bearers.push(callBearer.getStore());
    return {
      version: 1,
      ok: true,
      data: {
        entries: [
          {
            namespaceInfo: {
              id: 'id-0',
              name: 'orders',
              description: '',
              ownerEmail: '',
              state: 'registered',
              stateCode: 1,
            },
            isGlobal: false,
            historyArchival: { state: 'disabled', stateCode: 1 },
            visibilityArchival: { state: 'disabled', stateCode: 1 },
            observation: {},
          },
        ],
        observation: {},
      },
    };
  },
} as unknown as OperationExecutor;

vi.mock('../../src/lib/server/registry.js', () => ({
  getConnectionRegistry: () => registryFor(connectionWith(executor)),
}));
vi.mock('../../src/lib/server/profiles.js', () => ({
  listProfiles: async () => [{ id: 'local' }],
}));
vi.mock('../../src/lib/server/oidc/index.js', () => ({
  getOidcSignIn: async () => ({
    bearerFor: async (sessionKey: string | undefined) =>
      sessionKey === 'signed-in' ? 'token-for-signed-in' : undefined,
  }),
}));

test('the root redirect lists namespaces with the signed-in session’s bearer', async () => {
  const { load } = await import('../../src/routes/+page.server.js');
  const cookies = {
    get: vi.fn((name: string) =>
      name === 'temporal-ui-session' ? 'signed-in' : undefined,
    ),
    set: vi.fn(),
  };
  const outcome = await Promise.resolve(
    load({
      cookies,
      url: new URL('http://127.0.0.1:5173/'),
    } as unknown as Parameters<typeof load>[0]),
  ).catch((thrown: unknown) => thrown);
  expect(bearers).toEqual(['token-for-signed-in']);
  // One usable namespace, so the redirect goes straight to it rather than to the chooser.
  expect(outcome).toMatchObject({
    status: 302,
    location: '/connections/local/namespaces/orders',
  });
});

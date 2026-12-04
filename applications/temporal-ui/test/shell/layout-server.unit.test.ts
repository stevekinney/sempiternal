import { expect, test, vi } from 'vitest';
import { lastNamespaceCookieName } from '../../src/lib/server/last-namespace.js';
import { load as loadRoot } from '../../src/routes/+layout.server.js';
import { load as loadConnection } from '../../src/routes/connections/[connectionId]/+layout.server.js';

function event<LoadEvent = Parameters<typeof loadConnection>[0]>(
  params: Record<string, string>,
  origin = 'http://127.0.0.1:5173',
) {
  const set = vi.fn();
  const cookies = { get: vi.fn(() => undefined), set };
  return {
    set,
    event: {
      cookies,
      params,
      parent: async () => ({ profiles: [{ id: 'local' }, { id: 'a/b' }] }),
      url: new URL(`${origin}/`),
    } as unknown as LoadEvent,
  };
}

test('writes the last-namespace cookie when the route carries a connection and a namespace', async () => {
  const { set, event: input } = event({
    connectionId: 'a/b',
    namespace: 'orders',
  });
  await loadConnection(input);
  expect(set).toHaveBeenCalledWith(lastNamespaceCookieName('a/b'), 'orders', {
    path: '/',
    httpOnly: true,
    sameSite: 'lax',
    secure: false,
  });
  expect(lastNamespaceCookieName('a/b')).toBe(
    'temporal-ui-last-namespace.a%2Fb',
  );
});

test('marks the last-namespace cookie Secure only over https, as the session cookie is', async () => {
  const { set, event: input } = event(
    { connectionId: 'local', namespace: 'orders' },
    'https://temporal.example.com',
  );
  await loadConnection(input);
  expect(set).toHaveBeenCalledWith(
    lastNamespaceCookieName('local'),
    'orders',
    expect.objectContaining({ secure: true }),
  );
});

test('does not remember a namespace on connection-level pages', async () => {
  const { set, event: input } = event({ connectionId: 'local' });
  await loadConnection(input);
  expect(set).not.toHaveBeenCalled();
});

test('rejects unknown connections before remembering a namespace', async () => {
  const { set, event: input } = event({
    connectionId: 'unknown',
    namespace: 'orders',
  });
  await expect(loadConnection(input)).rejects.toMatchObject({ status: 404 });
  expect(set).not.toHaveBeenCalled();
});

test('issues a session key and returns it with the profile list', async () => {
  const { set, event: input } = event<Parameters<typeof loadRoot>[0]>({});
  const data = (await loadRoot(input)) as {
    authorizationKey: string;
    profiles: { id: string }[];
  };
  expect(data.authorizationKey).toMatch(/^[0-9a-f-]{36}$/);
  expect(set).toHaveBeenCalledWith(
    'temporal-ui-session',
    data.authorizationKey,
    expect.objectContaining({ httpOnly: true, sameSite: 'strict' }),
  );
  expect(Array.isArray(data.profiles)).toBe(true);
});

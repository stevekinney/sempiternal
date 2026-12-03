import { expect, test, vi } from 'vitest';
import { lastNamespaceCookieName } from '../../src/lib/server/last-namespace.js';
import { load } from '../../src/routes/+layout.server.js';

function event(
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
      url: new URL(`${origin}/`),
    } as unknown as Parameters<typeof load>[0],
  };
}

test('writes the last-namespace cookie when the route carries a connection and a namespace', async () => {
  const { set, event: input } = event({
    connectionId: 'a/b',
    namespace: 'orders',
  });
  await load(input);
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
  await load(input);
  expect(set).toHaveBeenCalledWith(
    lastNamespaceCookieName('local'),
    'orders',
    expect.objectContaining({ secure: true }),
  );
});

test('does not write the cookie without a namespace parameter', async () => {
  for (const params of [{}, { connectionId: 'local' }] as Record<
    string,
    string
  >[]) {
    const { set, event: input } = event(params);
    await load(input);
    expect(set.mock.calls.map(([name]) => name)).not.toContain(
      lastNamespaceCookieName('local'),
    );
    expect(
      set.mock.calls.every(
        ([name]) => !String(name).startsWith('temporal-ui-last-namespace.'),
      ),
    ).toBe(true);
  }
});

test('issues a session key and returns it with the profile list', async () => {
  const { set, event: input } = event({});
  const data = (await load(input)) as {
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

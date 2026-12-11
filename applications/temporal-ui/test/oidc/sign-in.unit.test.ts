// The sign-in flow against the repository's OIDC fixture provider (a real `oidc-provider` issuer),
// with the gateway in front of a recording executor that stands in for Temporal and records the
// bearer each call would send.

import { createServer } from 'node:net';
import { once } from 'node:events';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { OperationExecutor } from 'sempiternal-web/server';
import {
  authorizationRedirect,
  startOidcFixture,
} from '../../../../fixtures/oidc/provider.ts';
import { createGatewayHandler } from '../../src/lib/server/gateway.js';
import { callBearer } from '../../src/lib/server/oidc/call-bearer.js';
import type { OidcConfiguration } from '../../src/lib/server/oidc/configuration.js';
import {
  createOidcSignIn,
  InvalidSignInState,
  safeReturnPath,
  type OidcSignIn,
} from '../../src/lib/server/oidc/sign-in.js';
import {
  connectionWith,
  envelope,
  post,
  registryFor,
} from '../server/support.js';

async function freePort() {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const { port } = server.address() as { port: number };
  server.close();
  await once(server, 'close');
  return port;
}

let fixture: Awaited<ReturnType<typeof startOidcFixture>>;
let configuration: OidcConfiguration;
const secret = 'web-fixture-secret';

beforeAll(async () => {
  const callback = new URL(
    `http://127.0.0.1:${await freePort()}/auth/sso/callback`,
  );
  fixture = await startOidcFixture({
    webRedirect: callback,
    webSecret: secret,
    temporalNamespace: 'default',
  });
  configuration = {
    providerUrl: fixture.issuer.href,
    clientId: fixture.webClientId,
    clientSecret: secret,
    scopes: ['openid', 'offline_access', 'temporal'],
    callbackUrl: callback.href,
    options: {},
    useIdTokenAsBearer: false,
  };
});
afterAll(() => fixture?.close());

/** Runs a full sign-in for `signIn` and returns the provider's redirect back to the app. */
async function providerRedirect(signIn: OidcSignIn, returnPath = '/') {
  const { location, state } = await signIn.begin(returnPath);
  const callback = await authorizationRedirect(
    location,
    new URL(configuration.callbackUrl),
  );
  return { location, state, callback };
}

function recordingGateway(signIn: OidcSignIn) {
  const bearers: (string | undefined)[] = [];
  const executor = {
    descriptor: () => ({ behavior: 'read' }),
    execute: async () => {
      bearers.push(callBearer.getStore());
      return { version: 1, ok: true, data: { count: '1' } };
    },
  } as unknown as OperationExecutor;
  const handler = createGatewayHandler({
    registry: registryFor(connectionWith(executor)),
    bearerFor: signIn.bearerFor,
  });
  const call = async (sessionKey: string | undefined) => {
    const response = await handler({
      request: post(
        envelope(
          'workflow.count',
          { namespace: 'default' },
          { connectionId: 'local', authorizationKey: sessionKey ?? 'none' },
        ),
      ),
      connectionId: 'local',
      origin: 'http://127.0.0.1:5173',
      sessionKey,
    });
    return (await response.json()) as {
      ok: boolean;
      error?: { code: string };
    };
  };
  return { call, bearers };
}

describe('OIDC sign-in through the fixture provider', () => {
  test('/auth/sso sends the browser to the provider with state, nonce and a PKCE S256 challenge', async () => {
    const signIn = createOidcSignIn(configuration);
    const { location, state } = await signIn.begin('/connections');
    expect(location.origin).toBe(fixture.issuer.origin);
    expect(location.searchParams.get('state')).toBe(state);
    expect(location.searchParams.get('nonce')).toBeTruthy();
    expect(location.searchParams.get('code_challenge')).toMatch(/^[\w-]{43}$/);
    expect(location.searchParams.get('code_challenge_method')).toBe('S256');
    expect(location.searchParams.get('redirect_uri')).toBe(
      configuration.callbackUrl,
    );
    expect(location.searchParams.get('scope')).toBe(
      'openid offline_access temporal',
    );
  });

  test('a gateway call without a signed-in session is UNAUTHENTICATED and never reaches Temporal', async () => {
    const signIn = createOidcSignIn(configuration);
    const { call, bearers } = recordingGateway(signIn);
    expect((await call('a-session-that-never-signed-in')).error?.code).toBe(
      'UNAUTHENTICATED',
    );
    expect((await call(undefined)).error?.code).toBe('UNAUTHENTICATED');
    expect(bearers).toEqual([]);
  });

  test('a callback whose state differs from the browser’s cookie establishes no session', async () => {
    const signIn = createOidcSignIn(configuration);
    const { callback } = await providerRedirect(signIn);
    await expect(
      signIn.complete(callback, 'a-different-state', 'session-wrong-state'),
    ).rejects.toBeInstanceOf(InvalidSignInState);
    expect(await signIn.bearerFor('session-wrong-state')).toBeUndefined();
  });

  test('a callback with no state cookie, or a state this app never issued, establishes no session', async () => {
    const signIn = createOidcSignIn(configuration);
    const { callback, state } = await providerRedirect(signIn);
    await expect(
      signIn.complete(callback, undefined, 'session-no-cookie'),
    ).rejects.toBeInstanceOf(InvalidSignInState);
    const forged = new URL(callback);
    forged.searchParams.set('state', 'forged');
    await expect(
      signIn.complete(forged, 'forged', 'session-forged'),
    ).rejects.toBeInstanceOf(InvalidSignInState);
    expect(await signIn.bearerFor('session-no-cookie')).toBeUndefined();
    expect(await signIn.bearerFor('session-forged')).toBeUndefined();
    // The genuine state still completes once, and only once.
    await expect(
      signIn.complete(callback, state, 'session-genuine'),
    ).resolves.toEqual({ returnPath: '/' });
    await expect(
      signIn.complete(callback, state, 'session-replayed'),
    ).rejects.toBeInstanceOf(InvalidSignInState);
  });

  test('the right state establishes a session, and its gateway calls carry the access token as the bearer', async () => {
    const signIn = createOidcSignIn(configuration);
    const { callback, state } = await providerRedirect(
      signIn,
      '/connections/local',
    );
    await expect(
      signIn.complete(callback, state, 'session-signed-in'),
    ).resolves.toEqual({ returnPath: '/connections/local' });
    const bearer = await signIn.bearerFor('session-signed-in');
    expect(bearer).toBeTruthy();
    // A JWT access token for the fixture's Temporal resource.
    expect(bearer!.split('.')).toHaveLength(3);

    const { call, bearers } = recordingGateway(signIn);
    expect(await call('session-signed-in')).toMatchObject({ ok: true });
    expect(bearers).toEqual([bearer]);
    expect((await call('another-session')).error?.code).toBe('UNAUTHENTICATED');
    expect(bearers).toEqual([bearer]);

    signIn.signOut('session-signed-in');
    expect((await call('session-signed-in')).error?.code).toBe(
      'UNAUTHENTICATED',
    );
  });

  test('an expired access token is refreshed with the refresh token', async () => {
    let clock = Date.now();
    const signIn = createOidcSignIn(configuration, undefined, () => clock);
    const { callback, state } = await providerRedirect(signIn);
    await signIn.complete(callback, state, 'session-refresh');
    const first = await signIn.bearerFor('session-refresh');
    // The fixture's access tokens live 30 seconds: one call later is still the same token.
    expect(await signIn.bearerFor('session-refresh')).toBe(first);
    clock += 60 * 60 * 1000;
    const second = await signIn.bearerFor('session-refresh');
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
  });

  test('concurrent calls on an expired session share one refresh and keep the session', async () => {
    let clock = Date.now();
    const signIn = createOidcSignIn(configuration, undefined, () => clock);
    const { callback, state } = await providerRedirect(signIn);
    await signIn.complete(callback, state, 'session-concurrent');
    const first = await signIn.bearerFor('session-concurrent');
    clock += 60 * 60 * 1000;
    // A page's parallel reads all reach the refresh point together; with a provider that rotates
    // single-use refresh tokens, separate refreshes would sign the person out.
    const refreshed = await Promise.all([
      signIn.bearerFor('session-concurrent'),
      signIn.bearerFor('session-concurrent'),
      signIn.bearerFor('session-concurrent'),
    ]);
    expect(refreshed[0]).toBeTruthy();
    expect(refreshed[0]).not.toBe(first);
    expect(new Set(refreshed).size).toBe(1);
    expect(await signIn.bearerFor('session-concurrent')).toBe(refreshed[0]);
  });
});

test('a return path never leaves the app', () => {
  expect(safeReturnPath('/connections/local?x=1')).toBe(
    '/connections/local?x=1',
  );
  for (const unsafe of [
    'https://evil.example',
    '//evil.example',
    '/\\evil',
    '',
    null,
    'relative',
    // URL parsing drops tabs and newlines, so each of these would become //evil.example.
    '/\n/evil.example',
    '/\t/evil.example',
    '/\r/evil.example',
    '/\u007f/evil.example',
  ])
    expect(safeReturnPath(unsafe)).toBe('/');
  // An encoded slash is a path segment on this app, not another origin.
  expect(safeReturnPath('/%2F/evil.example')).toBe('/%2F/evil.example');
});

import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { test } from 'node:test';
import * as oidc from 'openid-client';
import {
  TemporalOperationError,
  workflowOperations,
} from 'temporal-integration';
import {
  createAuthorizationScopes,
  createHttpHandler,
  createOperationExecutor,
  createSessionRefresh,
  installOperation,
} from 'temporal-integration/server';
import { createHttpTransport } from 'temporal-integration/http';
import { startOidcFixture } from './provider.ts';

async function authorizationRedirect(authorization: URL, callback: URL) {
  const cookies = new Map<string, string>();
  let url = authorization;
  for (let step = 0; step < 12; step++) {
    if (url.origin === callback.origin && url.pathname === callback.pathname)
      return url;
    assert.equal(url.origin, authorization.origin);
    const cookie = [...cookies.entries()]
      .map(([name, value]) => `${name}=${value}`)
      .join('; ');
    const response = await fetch(url, {
      redirect: 'manual',
      headers: { cookie },
    });
    assert.ok(
      response.status >= 300 && response.status < 400,
      `Unexpected authorization response: ${response.status}`,
    );
    for (const entry of response.headers.getSetCookie()) {
      const first = entry.split(';', 1)[0] ?? '';
      const separator = first.indexOf('=');
      if (separator > 0)
        cookies.set(first.slice(0, separator), first.slice(separator + 1));
    }
    const location = response.headers.get('location');
    assert.ok(location);
    url = new URL(location, url);
  }
  throw new Error('OIDC callback was not reached');
}

test('OIDC expiry, coalesced refresh, logout, and failed refresh revoke the old authorization scope', async () => {
  const fixture = await startOidcFixture();
  const scopes = createAuthorizationScopes();
  try {
    const client = await oidc.discovery(
      fixture.issuer,
      fixture.clientId,
      undefined,
      oidc.None(),
      { execute: [oidc.allowInsecureRequests] },
    );
    const verifier = oidc.randomPKCECodeVerifier();
    const state = oidc.randomState();
    const nonce = oidc.randomNonce();
    const authorization = oidc.buildAuthorizationUrl(client, {
      response_type: 'code',
      scope: 'openid offline_access',
      prompt: 'consent',
      redirect_uri: fixture.redirect.href,
      state,
      nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: 'S256',
    });
    const response = await authorizationRedirect(
      authorization,
      fixture.redirect,
    );
    const tokens = await oidc.authorizationCodeGrant(client, response, {
      pkceCodeVerifier: verifier,
      expectedState: state,
      expectedNonce: nonce,
    });
    const claims = tokens.claims();
    assert.equal(claims?.sub, 'fixture-user');
    assert.ok(tokens.refresh_token);
    const session = (refreshToken: string, expiresAt: number) => {
      const scope = { connectionId: 'fixture', authorizationKey: randomUUID() };
      return {
        principal: claims.sub,
        scope,
        expiresAt,
        refreshToken,
        revocation: scopes.open(scope.authorizationKey),
      };
    };
    let refreshCount = 0;
    const owner = createSessionRefresh({
      async refresh(current: ReturnType<typeof session>) {
        refreshCount++;
        const renewed = await oidc.refreshTokenGrant(
          client,
          current.refreshToken,
        );
        return session(
          renewed.refresh_token ?? current.refreshToken,
          Date.now() + (renewed.expires_in ?? 1) * 1000,
        );
      },
      onReplace(previous) {
        scopes.invalidate(previous.scope.authorizationKey);
      },
    });
    owner.replace(session(tokens.refresh_token, Date.now() - 1));
    const executor = createOperationExecutor([
      installOperation(workflowOperations.search, async () => ({
        entries: [],
      })),
    ]);
    const endpoint = new URL('/application', fixture.issuer);
    const handler = createHttpHandler({
      executor,
      origin: endpoint.origin,
      authenticate: () =>
        owner.current
          ? {
              principal: owner.current.principal,
              scope: owner.current.scope,
              expiresAt: owner.current.expiresAt,
              revocation: owner.current.revocation,
              authorize: ({ resource }) =>
                'namespace' in resource && resource.namespace === 'owned'
                  ? 'allowed'
                  : 'forbidden',
            }
          : undefined,
    });
    const read = (
      scope: ReturnType<typeof session>['scope'],
      namespace = 'owned',
    ) =>
      createHttpTransport({
        endpoint,
        context: scope,
        fetch: (request, parameters) =>
          handler(new Request(request, parameters)),
      }).execute(workflowOperations.search, {
        criteria: { namespace, query: '' },
      });
    const rejected = (code: string) => (error: unknown) =>
      error instanceof TemporalOperationError && error.detail.code === code;
    assert.ok(owner.current);
    const previous = owner.current.scope;
    await assert.rejects(read(previous), rejected('UNAUTHENTICATED'));
    const refresh = owner.refresh();
    assert.equal(refresh, owner.refresh());
    const active = await refresh;
    assert.equal(refreshCount, 1);
    assert.notEqual(active.scope.authorizationKey, previous.authorizationKey);
    await assert.rejects(read(previous), rejected('UNAUTHENTICATED'));
    await assert.rejects(read(active.scope, 'other'), rejected('FORBIDDEN'));
    assert.deepEqual((await read(active.scope)).entries, []);
    owner.logout();
    assert.equal(active.revocation.aborted, true);
    await assert.rejects(read(active.scope), rejected('UNAUTHENTICATED'));

    const failed = session(
      'fixture-invalid-refresh-token',
      Date.now() + 10_000,
    );
    owner.replace(failed);
    assert.deepEqual((await read(failed.scope)).entries, []);
    await assert.rejects(
      owner.refresh(),
      (error: unknown) =>
        error instanceof oidc.ResponseBodyError &&
        error.error === 'invalid_grant',
    );
    assert.equal(owner.current, undefined);
    assert.equal(failed.revocation.aborted, true);
    await assert.rejects(read(failed.scope), rejected('UNAUTHENTICATED'));
  } finally {
    scopes.dispose();
    await fixture.close();
  }
});

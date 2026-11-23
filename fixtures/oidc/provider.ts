import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import {
  createServer as createHttpsServer,
  type ServerOptions,
} from 'node:https';
import * as oidc from 'openid-client';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { once } from 'node:events';
import Provider from 'oidc-provider';
import type { Configuration } from 'oidc-provider';

/** Run an isolated OIDC issuer with a fixture-only deterministic login interaction. */
export async function startOidcFixture(
  options: {
    redirect?: URL;
    temporalNamespace?: string;
    webRedirect?: URL;
    webSecret?: string;
    tls?: ServerOptions;
    mcpResource?: URL;
  } = {},
) {
  let handle: (
    request: IncomingMessage,
    response: ServerResponse,
  ) => void = () => {};
  const listener = (request: IncomingMessage, response: ServerResponse) =>
    handle(request, response);
  const server = options.tls
    ? createHttpsServer(options.tls, listener)
    : createServer(listener);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('OIDC fixture failed to bind');
  const issuer = new URL(
    `${options.tls ? 'https' : 'http'}://127.0.0.1:${address.port}`,
  );
  const redirect = options.redirect ?? new URL('/callback', issuer);
  const clientId = 'toolkit-fixture';
  const webClientId = 'toolkit-web-fixture';
  const resource = options.mcpResource?.href ?? 'urn:temporal:fixture';
  const resourceScope = options.mcpResource ? 'workflow:read' : 'temporal';
  const resourceTokens = Boolean(
    options.temporalNamespace || options.mcpResource,
  );
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const jwk = privateKey.export({ format: 'jwk' });

  const provider = new Provider(issuer.href, {
    jwks: { keys: [{ ...jwk, use: 'sig', alg: 'RS256', kid: 'temporary' }] },
    cookies: { keys: [randomBytes(32).toString('hex')] },
    clients: [
      {
        client_id: clientId,
        redirect_uris: [redirect.href],
        response_types: ['code'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
      },
      ...(options.webRedirect
        ? [
            {
              client_id: webClientId,
              client_secret: options.webSecret,
              redirect_uris: [options.webRedirect.href],
              response_types: ['code'],
              token_endpoint_auth_method: 'client_secret_basic',
              grant_types: ['authorization_code', 'refresh_token'],
            } satisfies NonNullable<Configuration['clients']>[number],
          ]
        : []),
    ],
    pkce: { required: (_context, client) => client.clientId === clientId },
    features: {
      devInteractions: { enabled: false },
      ...(resourceTokens
        ? {
            resourceIndicators: {
              enabled: true,
              defaultResource: () => resource,
              getResourceServerInfo: () => ({
                scope: resourceScope,
                accessTokenFormat: 'jwt',
              }),
              useGrantedResource: () => true,
            },
          }
        : {}),
    },
    extraTokenClaims: () =>
      options.temporalNamespace
        ? {
            permissions: [
              `${options.temporalNamespace}:write`,
              'temporal-system:read',
            ],
          }
        : {},
    interactions: {
      url: (_context, interaction) => `/interaction/${interaction.uid}`,
    },
    findAccount: async (_context, accountId) =>
      accountId === 'fixture-user'
        ? { accountId, claims: async () => ({ sub: accountId }) }
        : undefined,
    issueRefreshToken: async () => true,
    ttl: {
      AccessToken: 30,
      AuthorizationCode: 30,
      Interaction: 30,
      Session: 60,
      Grant: 60,
      RefreshToken: 60,
      IdToken: 30,
    },
  });
  const callback = provider.callback();
  handle = (request, response) => {
    if (!request.url?.startsWith('/interaction/')) {
      callback(request, response);
      return;
    }
    void (async () => {
      const { prompt, session, params } = await provider.interactionDetails(
        request,
        response,
      );
      if (prompt.name === 'login') {
        await provider.interactionFinished(request, response, {
          login: { accountId: 'fixture-user' },
        });
        return;
      }
      if (prompt.name !== 'consent' || !session)
        throw new Error('Unexpected OIDC interaction');
      const grant = new provider.Grant({
        clientId: String(params.client_id),
        accountId: session.accountId,
      });
      grant.addOIDCScope('openid offline_access');
      if (resourceTokens) grant.addResourceScope(resource, resourceScope);
      const grantId = await grant.save();
      await provider.interactionFinished(
        request,
        response,
        { consent: { grantId } },
        { mergeWithLastSubmission: true },
      );
    })().catch(() => {
      response.statusCode = 500;
      response.end('OIDC fixture interaction failed');
    });
  };

  return {
    issuer,
    redirect,
    clientId,
    webClientId,
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

/** Follow fixture issuer redirects without sending cookies outside its flow. */
export async function authorizationRedirect(
  authorization: URL,
  callback: URL,
  cookies = new Map<string, string>(),
) {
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

/** Complete a PKCE authorization-code flow for a fixture resource. */
export async function issueFixtureToken(
  fixture: Awaited<ReturnType<typeof startOidcFixture>>,
  resource: string,
  scope: string,
) {
  const client = await oidc.discovery(
    fixture.issuer,
    fixture.clientId,
    undefined,
    oidc.None(),
    fixture.issuer.protocol === 'http:'
      ? { execute: [oidc.allowInsecureRequests] }
      : undefined,
  );
  const verifier = oidc.randomPKCECodeVerifier();
  const state = oidc.randomState();
  const nonce = oidc.randomNonce();
  const authorization = oidc.buildAuthorizationUrl(client, {
    response_type: 'code',
    scope: `openid ${scope}`,
    resource,
    redirect_uri: fixture.redirect.href,
    state,
    nonce,
    code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
    code_challenge_method: 'S256',
  });
  const response = await authorizationRedirect(authorization, fixture.redirect);
  const tokens = await oidc.authorizationCodeGrant(
    client,
    response,
    {
      pkceCodeVerifier: verifier,
      expectedState: state,
      expectedNonce: nonce,
    },
    { resource },
  );
  return tokens.access_token;
}

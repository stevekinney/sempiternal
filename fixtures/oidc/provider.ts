import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { once } from 'node:events';
import Provider from 'oidc-provider';

/** Run an isolated OIDC issuer with a fixture-only deterministic login interaction. */
export async function startOidcFixture() {
  let handle: (
    request: IncomingMessage,
    response: ServerResponse,
  ) => void = () => {};
  const server = createServer((request, response) => handle(request, response));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('OIDC fixture failed to bind');
  const issuer = new URL(`http://127.0.0.1:${address.port}`);
  const redirect = new URL('/callback', issuer);
  const clientId = 'toolkit-fixture';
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
    ],
    pkce: { required: () => true },
    features: { devInteractions: { enabled: false } },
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
      const { prompt, session } = await provider.interactionDetails(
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
        clientId,
        accountId: session.accountId,
      });
      grant.addOIDCScope('openid offline_access');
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
    async close() {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) =>
        server.close((error) => (error ? reject(error) : resolve())),
      );
    },
  };
}

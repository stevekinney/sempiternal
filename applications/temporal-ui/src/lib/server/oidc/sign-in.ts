// Sign-in through an OIDC provider, for an app started with an OIDC file. The flow is an
// authorization-code grant with PKCE (S256), a random `state` bound to the browser by a cookie, and
// a `nonce` checked in the ID token. Tokens never reach the browser: they are kept here, keyed by
// the gateway session key, and the gateway hands the bearer to each Temporal call.

import * as oidc from 'openid-client';
import type { OidcConfiguration } from './configuration.js';

/** How long a started sign-in may take before its `state` is forgotten. */
const pendingLifetimeMs = 10 * 60 * 1000;
/** The most sign-ins that may be pending at once; the oldest is dropped past this. */
const maximumPending = 64;
/** Refresh a token this long before it expires, or at half its lifetime when that is shorter. */
const refreshMarginMs = 30 * 1000;

type Pending = {
  verifier: string;
  nonce: string;
  returnPath: string;
  startedAt: number;
};

type SignedIn = {
  accessToken: string;
  idToken?: string;
  /** When the ID token itself expires (its `exp`), which a refresh that omits it does not extend. */
  idTokenExpiresAt?: number;
  refreshToken?: string;
  /** Milliseconds since the epoch, when the provider said. */
  expiresAt?: number;
  /** When to refresh: the margin before `expiresAt`, never sooner than half the token's lifetime. */
  refreshAt?: number;
};

/** The `exp` of a JWT, in milliseconds since the epoch, or undefined when it carries none. */
const expiryOf = (token: string | undefined): number | undefined => {
  if (token === undefined) return undefined;
  try {
    const claims = JSON.parse(
      Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8'),
    ) as { exp?: unknown };
    return typeof claims.exp === 'number' ? claims.exp * 1000 : undefined;
  } catch {
    return undefined;
  }
};

export class InvalidSignInState extends Error {
  constructor() {
    super(
      'The sign-in response does not match a sign-in this browser started.',
    );
  }
}

export type OidcSignIn = {
  readonly configuration: OidcConfiguration;
  /** Starts a sign-in: the provider URL to send the browser to, and the `state` to set as a cookie. */
  begin(returnPath: string): Promise<{ location: URL; state: string }>;
  /**
   * Finishes a sign-in from the provider's redirect. `cookieState` is the state cookie the browser
   * sent; a missing or different one, or an unknown state, throws `InvalidSignInState`.
   */
  complete(
    callback: URL,
    cookieState: string | undefined,
    sessionKey: string,
  ): Promise<{ returnPath: string }>;
  /** The Temporal bearer for a session, refreshed when it is about to expire; `undefined` when signed out. */
  bearerFor(sessionKey: string | undefined): Promise<string | undefined>;
  signOut(sessionKey: string | undefined): void;
};

/** Only a path on this app: never a scheme, host or `//` that would leave it. */
export function safeReturnPath(raw: string | null | undefined): string {
  if (
    !raw ||
    !raw.startsWith('/') ||
    raw.startsWith('//') ||
    raw.includes('\\') ||
    // URL parsing drops tabs and newlines, so `/\n/evil.example` would become `//evil.example`.
    // oxlint-disable-next-line no-control-regex -- control characters are what this rejects
    /[\u0000-\u001f\u007f]/.test(raw)
  )
    return '/';
  // What the browser will follow must still be this app: resolved against an origin, the path
  // keeps it.
  const base = new URL('http://app.invalid');
  return new URL(raw, base).origin === base.origin ? raw : '/';
}

export type ProviderDiscovery = (
  configuration: OidcConfiguration,
) => Promise<oidc.Configuration>;

/** Reads the provider's metadata from `providerUrl`, checking it names `issuerUrl` when one is set. */
export const discoverProvider: ProviderDiscovery = async (configuration) => {
  const insecure = configuration.providerUrl.startsWith('http://');
  const authentication = configuration.clientSecret
    ? oidc.ClientSecretBasic(configuration.clientSecret)
    : oidc.None();
  const options = insecure
    ? { execute: [oidc.allowInsecureRequests] }
    : undefined;
  if (configuration.issuerUrl === undefined)
    return oidc.discovery(
      new URL(configuration.providerUrl),
      configuration.clientId,
      undefined,
      authentication,
      options,
    );
  const metadataUrl = new URL(
    '.well-known/openid-configuration',
    configuration.providerUrl.endsWith('/')
      ? configuration.providerUrl
      : `${configuration.providerUrl}/`,
  );
  const response = await fetch(metadataUrl);
  if (!response.ok)
    throw new Error(
      `The OIDC provider metadata could not be read (HTTP ${response.status}).`,
    );
  const metadata = (await response.json()) as oidc.ServerMetadata;
  if (metadata.issuer !== configuration.issuerUrl)
    throw new Error(
      'The OIDC provider metadata names a different issuer than the configured issuerUrl.',
    );
  const server = new oidc.Configuration(
    metadata,
    configuration.clientId,
    undefined,
    authentication,
  );
  if (insecure) oidc.allowInsecureRequests(server);
  return server;
};

export function createOidcSignIn(
  configuration: OidcConfiguration,
  discover: ProviderDiscovery = discoverProvider,
  now: () => number = Date.now,
): OidcSignIn {
  let provider: Promise<oidc.Configuration> | undefined;
  const server = () => {
    provider ??= discover(configuration).catch((error: unknown) => {
      provider = undefined;
      throw error;
    });
    return provider;
  };
  const pending = new Map<string, Pending>();
  const sessions = new Map<string, SignedIn>();

  const forgetExpired = () => {
    for (const [state, entry] of pending)
      if (now() - entry.startedAt > pendingLifetimeMs) pending.delete(state);
    while (pending.size >= maximumPending)
      pending.delete(pending.keys().next().value!);
  };

  const store = (
    sessionKey: string,
    tokens: oidc.TokenEndpointResponse,
    previous?: SignedIn,
  ) => {
    const lifetimeMs =
      tokens.expires_in === undefined ? undefined : tokens.expires_in * 1000;
    sessions.set(sessionKey, {
      accessToken: tokens.access_token,
      idToken: tokens.id_token ?? previous?.idToken,
      idTokenExpiresAt:
        tokens.id_token === undefined
          ? previous?.idTokenExpiresAt
          : expiryOf(tokens.id_token),
      refreshToken: tokens.refresh_token ?? previous?.refreshToken,
      expiresAt: lifetimeMs === undefined ? undefined : now() + lifetimeMs,
      refreshAt:
        lifetimeMs === undefined
          ? undefined
          : now() + lifetimeMs - Math.min(refreshMarginMs, lifetimeMs / 2),
    });
  };

  /** The refresh in flight for each session, shared by every call that finds it expired. */
  const refreshing = new Map<string, Promise<SignedIn | undefined>>();

  /**
   * Exchanges a session's refresh token once. A refused refresh ends the session. A session signed
   * out, or signed in again, while the refresh ran keeps what it has now: the refresh never brings
   * back a session that ended or overwrites a newer one.
   */
  const refreshSession = async (
    sessionKey: string,
    session: SignedIn,
  ): Promise<SignedIn | undefined> => {
    if (session.refreshToken === undefined) {
      sessions.delete(sessionKey);
      return undefined;
    }
    let tokens: oidc.TokenEndpointResponse;
    try {
      tokens = await oidc.refreshTokenGrant(
        await server(),
        session.refreshToken,
      );
    } catch {
      if (sessions.get(sessionKey) === session) sessions.delete(sessionKey);
      return undefined;
    }
    if (sessions.get(sessionKey) !== session) return sessions.get(sessionKey);
    store(sessionKey, tokens, session);
    return sessions.get(sessionKey);
  };

  return {
    configuration,
    async begin(returnPath) {
      const discovered = await server();
      forgetExpired();
      const verifier = oidc.randomPKCECodeVerifier();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      pending.set(state, {
        verifier,
        nonce,
        returnPath: safeReturnPath(returnPath),
        startedAt: now(),
      });
      const location = oidc.buildAuthorizationUrl(discovered, {
        ...configuration.options,
        response_type: 'code',
        redirect_uri: configuration.callbackUrl,
        scope: configuration.scopes.join(' '),
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: 'S256',
      });
      return { location, state };
    },
    async complete(callback, cookieState, sessionKey) {
      const state = callback.searchParams.get('state');
      const entry = state === null ? undefined : pending.get(state);
      if (
        state === null ||
        cookieState === undefined ||
        cookieState !== state ||
        entry === undefined ||
        now() - entry.startedAt > pendingLifetimeMs
      )
        throw new InvalidSignInState();
      pending.delete(state);
      const tokens = await oidc.authorizationCodeGrant(
        await server(),
        callback,
        {
          pkceCodeVerifier: entry.verifier,
          expectedState: state,
          expectedNonce: entry.nonce,
          idTokenExpected: true,
        },
        { redirect_uri: configuration.callbackUrl },
      );
      store(sessionKey, tokens);
      return { returnPath: entry.returnPath };
    },
    async bearerFor(sessionKey) {
      if (sessionKey === undefined) return undefined;
      let session = sessions.get(sessionKey);
      if (session === undefined) return undefined;
      if (session.refreshAt !== undefined && session.refreshAt <= now()) {
        // One refresh per session at a time: a page's parallel reads all reach this point
        // together, and a provider that rotates single-use refresh tokens would refuse every
        // refresh after the first and sign the person out.
        let refresh = refreshing.get(sessionKey);
        if (refresh === undefined) {
          refresh = refreshSession(sessionKey, session).finally(() =>
            refreshing.delete(sessionKey),
          );
          refreshing.set(sessionKey, refresh);
        }
        session = await refresh;
        if (session === undefined) return undefined;
      }
      if (!configuration.useIdTokenAsBearer) return session.accessToken;
      // A refresh that returns no new ID token does not make the old one usable again: once it has
      // expired the person signs in again rather than the gateway forwarding a dead bearer.
      if (
        session.idTokenExpiresAt !== undefined &&
        session.idTokenExpiresAt <= now()
      ) {
        if (sessions.get(sessionKey) === session) sessions.delete(sessionKey);
        return undefined;
      }
      return session.idToken;
    },
    signOut(sessionKey) {
      if (sessionKey !== undefined) sessions.delete(sessionKey);
    },
  };
}

import { randomUUID } from 'node:crypto';
import * as oidc from 'openid-client';
import { lock } from 'proper-lockfile';
import { createServer } from 'node:http';
import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

const callbackPath = '/oidc/callback';
const maximumSessionBytes = 256 * 1024;
const sessionError = new Error(
  'could not use the configured OIDC session; run sempiternal auth login',
);

type Token = {
  access_token: string;
  token_type?: string;
  refresh_token?: string;
  expiry: string;
};

type Session = {
  issuer: string;
  clientId: string;
  subject: string;
  address: string;
  tls: boolean;
  token: Token;
};

function isLoopback(host: string) {
  return host === '127.0.0.1' || host === '::1' || host === '[::1]';
}

function secureUrl(raw: string, localIssuer = false) {
  try {
    const url = new URL(raw);
    return (
      !url.username &&
      !url.password &&
      !url.hash &&
      !!url.hostname &&
      (url.protocol === 'https:' ||
        (localIssuer && url.protocol === 'http:' && isLoopback(url.hostname)))
    );
  } catch {
    return false;
  }
}

async function discover(issuer: string, clientId: string) {
  if (!secureUrl(issuer, true))
    throw new Error('OIDC issuer must use HTTPS or a literal loopback address');
  const localIssuer = new URL(issuer).protocol === 'http:';
  const configuration = await oidc.discovery(
    new URL(issuer),
    clientId,
    undefined,
    oidc.None(),
    {
      execute: [
        oidc.enableNonRepudiationChecks,
        ...(localIssuer ? [oidc.allowInsecureRequests] : []),
      ],
      [oidc.customFetch]: (url, options) => {
        if (!secureUrl(url, localIssuer))
          throw new Error('OIDC endpoint requires HTTPS or literal loopback.');
        return fetch(url, {
          ...options,
          body:
            options.body instanceof Uint8Array
              ? Uint8Array.from(options.body)
              : options.body,
          redirect: 'error',
        });
      },
    },
  );
  const metadata = configuration.serverMetadata();
  if (
    ![
      metadata.authorization_endpoint,
      metadata.token_endpoint,
      metadata.jwks_uri,
    ].every(
      (endpoint) =>
        typeof endpoint === 'string' && secureUrl(endpoint, localIssuer),
    )
  )
    throw new Error('OIDC discovery returned invalid endpoints');
  return configuration;
}

function storeToken(
  tokens: Pick<
    Awaited<ReturnType<typeof oidc.refreshTokenGrant>>,
    'access_token' | 'token_type' | 'refresh_token' | 'expires_in'
  >,
): Token {
  if (
    tokens.expires_in === undefined ||
    typeof tokens.access_token !== 'string' ||
    tokens.token_type.toLowerCase() !== 'bearer'
  )
    throw new Error('OIDC returned an unusable access token');
  return {
    access_token: tokens.access_token,
    token_type: tokens.token_type,
    refresh_token: tokens.refresh_token,
    expiry: new Date(Date.now() + tokens.expires_in * 1000).toISOString(),
  };
}

async function withLock<T>(
  path: string,
  signal: AbortSignal,
  operation: () => Promise<T>,
) {
  let release: Awaited<ReturnType<typeof lock>> | undefined;
  while (!release) {
    signal.throwIfAborted();
    try {
      release = await lock(path, {
        realpath: false,
        lockfilePath: `${path}.refresh-lock`,
      });
    } catch (error) {
      if (
        !(error instanceof Error) ||
        !('code' in error) ||
        error.code !== 'ELOCKED'
      )
        throw error;
      await delay(50, undefined, { signal });
    }
  }
  try {
    return await operation();
  } finally {
    await release();
  }
}

async function readSession(path: string): Promise<Session> {
  try {
    const windows = process.platform === 'win32';
    if (windows && !(await lstat(path)).isFile()) throw sessionError;
    const file = await open(
      path,
      constants.O_RDONLY |
        constants.O_NONBLOCK |
        (windows ? 0 : constants.O_NOFOLLOW),
    );
    try {
      const information = await file.stat();
      if (
        !information.isFile() ||
        (!windows && (information.mode & 0o77) !== 0) ||
        information.size > maximumSessionBytes
      )
        throw sessionError;
      const buffer = Buffer.alloc(maximumSessionBytes + 1);
      const { bytesRead } = await file.read(buffer);
      if (bytesRead > maximumSessionBytes) throw sessionError;
      const session = JSON.parse(
        buffer.toString('utf8', 0, bytesRead),
      ) as Session;
      if (
        typeof session.issuer !== 'string' ||
        typeof session.clientId !== 'string' ||
        typeof session.subject !== 'string' ||
        typeof session.address !== 'string' ||
        typeof session.tls !== 'boolean' ||
        typeof session.token?.access_token !== 'string' ||
        typeof session.token.expiry !== 'string'
      )
        throw sessionError;
      return session;
    } finally {
      await file.close();
    }
  } catch {
    throw sessionError;
  }
}

async function writeSession(path: string, session: Session) {
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${dirname(path)}/.temporal-session-${randomUUID()}`;
  try {
    const file = await open(temporary, 'wx', 0o600);
    try {
      await file.writeFile(`${JSON.stringify(session)}\n`);
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temporary, path);
  } catch {
    await unlink(temporary).catch(() => {});
    throw sessionError;
  }
}

function validToken(token: Token) {
  return (
    /^[A-Za-z0-9_~+./-]+=*$/.test(token.access_token) &&
    new Date(token.expiry).getTime() > Date.now() &&
    (!token.token_type || token.token_type.toLowerCase() === 'bearer')
  );
}

export type OperatorOIDCLoginOptions = {
  sessionFile: string;
  issuer: string;
  clientId: string;
  scopes?: readonly string[];
  address?: string;
  tls?: boolean;
  callbackPort?: number;
};

export type OperatorOIDCSessionStatus = {
  issuer: string;
  subject: string;
  address: string;
  expiresAt: string;
};

async function login(
  options: OperatorOIDCLoginOptions,
  onAuthorization: (url: string) => void,
  signal: AbortSignal,
): Promise<OperatorOIDCSessionStatus> {
  const {
    sessionFile,
    issuer,
    clientId,
    scopes = ['openid', 'offline_access'],
    address = '127.0.0.1:7233',
    tls = false,
    callbackPort = 0,
  } = options;
  const path = resolve(sessionFile);
  if (
    !issuer ||
    !clientId ||
    !Number.isInteger(callbackPort) ||
    callbackPort < 0 ||
    callbackPort > 65535 ||
    (!tls && !/^(127\.0\.0\.1|\[::1\]):\d+$/.test(address))
  )
    throw new Error(
      'Login requires an issuer, client ID, valid callback port, and a TLS or literal loopback Temporal address.',
    );
  signal.throwIfAborted();
  const configuration = await discover(issuer, clientId);
  const verifier = oidc.randomPKCECodeVerifier();
  const nonce = oidc.randomNonce();
  const state = oidc.randomState();
  const challenge = await oidc.calculatePKCECodeChallenge(verifier);
  const server = createServer((request, response) => {
    const url = new URL(request.url ?? '/', 'http://127.0.0.1');
    if (
      request.method !== 'GET' ||
      url.pathname !== callbackPath ||
      url.searchParams.get('state') !== state
    ) {
      response.writeHead(400);
      response.end('Unexpected login state.');
      return;
    }
    const code = url.searchParams.get('code');
    if (!code && !url.searchParams.has('error')) {
      response.writeHead(400);
      response.end('Missing login response.');
      return;
    }
    response.writeHead(200, { 'cache-control': 'no-store' });
    response.end('Login response received. You can return to the terminal.');
    void (async () => {
      callback(url.search, url.searchParams.has('error'));
    })();
  });
  let callback!: (query: string, denied: boolean) => void;
  const result = new Promise<string>((resolve, reject) => {
    callback = (query, denied) =>
      denied
        ? reject(new Error('OIDC browser login was denied'))
        : resolve(query);
  });
  signal.throwIfAborted();
  server.listen(callbackPort, '127.0.0.1');
  await once(server, 'listening');
  const bound = server.address();
  if (!bound || typeof bound === 'string')
    throw new Error('could not open the OIDC loopback callback listener');
  const redirect = `http://127.0.0.1:${bound.port}${callbackPath}`;
  const authorization = oidc.buildAuthorizationUrl(configuration, {
    redirect_uri: redirect,
    response_type: 'code',
    scope: [...new Set(['openid', ...scopes])].join(' '),
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    ...(scopes.includes('offline_access') ? { prompt: 'consent' } : {}),
  });
  let query: string;
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(5 * 60_000)]);
  let cancel: (() => void) | undefined;
  try {
    lifetime.throwIfAborted();
    const aborted = new Promise<never>((_, reject) => {
      cancel = () =>
        reject(new Error('OIDC browser login was canceled or timed out'));
      lifetime.addEventListener('abort', cancel, { once: true });
    });
    onAuthorization(authorization.href);
    query = await Promise.race([result, aborted]);
  } finally {
    if (cancel) lifetime.removeEventListener('abort', cancel);
    server.close();
  }
  signal.throwIfAborted();
  const tokens = await oidc.authorizationCodeGrant(
    configuration,
    new URL(query, redirect),
    {
      pkceCodeVerifier: verifier,
      expectedState: state,
      expectedNonce: nonce,
    },
  );
  const subject = tokens.claims()?.sub;
  if (!subject) throw new Error('OIDC did not verify the identity.');
  const token = storeToken(tokens);
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const session = { issuer, clientId, subject, address, tls, token };
  await withLock(
    path,
    AbortSignal.any([signal, AbortSignal.timeout(500)]),
    async () => {
      signal.throwIfAborted();
      await writeSession(path, session);
    },
  );
  return sessionStatus(session);
}

function sessionStatus(session: Session): OperatorOIDCSessionStatus {
  return {
    issuer: session.issuer,
    subject: session.subject,
    address: session.address,
    expiresAt: session.token.expiry,
  };
}

/** Begin a loopback browser sign-in for a preconfigured local OIDC session. */
export async function beginOperatorOIDCLogin(
  options: OperatorOIDCLoginOptions,
  signal = new AbortController().signal,
) {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const completion = login(options, resolve, signal);
  void completion.catch(reject);
  return { authorizationUrl: await promise, completion };
}

/** Read public identity and expiration information for a configured session file. */
export async function inspectOperatorOIDCSession(path: string) {
  try {
    await lstat(path);
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
      return;
    throw sessionError;
  }
  return sessionStatus(await readSession(path));
}

/** Remove a configured local OIDC session under the credential lock. */
export async function clearOperatorOIDCSession(path: string) {
  try {
    await withLock(resolve(path), AbortSignal.timeout(15_000), () =>
      unlink(path),
    );
  } catch (error) {
    if (
      !(error instanceof Error) ||
      !('code' in error) ||
      error.code !== 'ENOENT'
    )
      throw new Error('could not remove the OIDC session', { cause: error });
  }
}

export async function readOperatorOIDCToken(
  sessionFile: string,
  address: string,
  tls: boolean,
): Promise<string> {
  sessionFile = resolve(sessionFile);
  let session = await readSession(sessionFile);
  if (session.address !== address || session.tls !== tls)
    throw new Error(
      'the OIDC session belongs to a different Temporal address or TLS mode',
    );
  if (validToken(session.token)) return session.token.access_token;
  if (!session.token.refresh_token) throw sessionError;
  return withLock(sessionFile, AbortSignal.timeout(15_000), async () => {
    session = await readSession(sessionFile);
    if (session.address !== address || session.tls !== tls) throw sessionError;
    if (validToken(session.token)) return session.token.access_token;
    const refreshToken = session.token.refresh_token;
    if (!refreshToken) throw sessionError;
    const configuration = await discover(session.issuer, session.clientId);
    const tokens = await oidc.refreshTokenGrant(configuration, refreshToken);
    if (tokens.id_token && tokens.claims()?.sub !== session.subject)
      throw sessionError;
    const token = storeToken(tokens);
    session.token = {
      ...token,
      refresh_token: token.refresh_token ?? session.token.refresh_token,
    };
    await writeSession(sessionFile, session);
    return token.access_token;
  });
}

import { hostOperations } from 'temporal-web';
import {
  createLocalOperatorHost,
  createOperationExecutor,
  installHostOperations,
} from 'temporal-web/server';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { Client, Connection } from '@temporalio/client';
import { workflowOperations } from 'temporal-web';
import { z } from 'zod';
import { authorizationRedirect, startOidcFixture } from '../oidc/provider.ts';
import {
  operatorEntry,
  toolkitExecutable,
} from '../../tooling/temporal-server.ts';
import { startTemporalServer } from './environment.ts';
import { cliInvoker, mcpInvoker } from './parity-transports.ts';
import { fixtureTransport } from './workflow-assertions.ts';

const execute = promisify(execFile);
const ownedRoot = fileURLToPath(new URL('../../.toolkit/', import.meta.url));

async function reservePorts() {
  const listeners = [createServer(), createServer()];
  try {
    await Promise.all(
      listeners.map(async (listener) => {
        const listening = once(listener, 'listening');
        listener.listen(0, '127.0.0.1');
        await listening;
      }),
    );
    const [first, second] = listeners.map((listener) => listener.address());
    assert.ok(first && typeof first !== 'string');
    assert.ok(second && typeof second !== 'string');
    return { callbackPort: first.port, uiPort: second.port };
  } finally {
    for (const listener of listeners) if (listener.listening) listener.close();
  }
}

function updateCookies(cookies: Map<string, string>, response: Response) {
  for (const header of response.headers.getSetCookie()) {
    const first = header.split(';', 1)[0] ?? '';
    const separator = first.indexOf('=');
    if (separator > 0)
      cookies.set(first.slice(0, separator), first.slice(separator + 1));
  }
}

function cookieHeader(cookies: Map<string, string>) {
  return [...cookies].map(([name, value]) => `${name}=${value}`).join('; ');
}

function webTokens(cookies: Map<string, string>) {
  let encoded = '';
  for (let index = 0; cookies.has(`user${index}`); index++) {
    encoded += cookies.get(`user${index}`);
  }
  return z
    .object({ AccessToken: z.string(), IDToken: z.string() })
    .parse(JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')));
}

function redirected(response: Response, path: URL) {
  assert.ok(response.status >= 300 && response.status < 400);
  const location = response.headers.get('location');
  assert.ok(location);
  return new URL(location, path);
}

const sessionSchema = z.looseObject({
  token: z.looseObject({
    access_token: z.string(),
    refresh_token: z.string(),
    expiry: z.string(),
  }),
});

async function verifyOIDC() {
  const binary = await toolkitExecutable();
  await mkdir(ownedRoot, { recursive: true });
  const directory = await mkdtemp(join(ownedRoot, 'oidc-parity-'));
  const namespace = `fixture-oidc-${randomUUID()}`;
  const { callbackPort, uiPort } = await reservePorts();
  const callback = new URL(`http://127.0.0.1:${callbackPort}/oidc/callback`);
  const uiBase = new URL(`http://127.0.0.1:${uiPort}/`);
  const webCallback = new URL('/auth/sso/callback', uiBase);
  const webSecret = randomUUID();
  const issuer = await startOidcFixture({
    redirect: callback,
    temporalNamespace: namespace,
    webRedirect: webCallback,
    webSecret,
  });
  try {
    const discovery = z
      .object({ jwks_uri: z.url(), issuer: z.url() })
      .parse(
        await (
          await fetch(
            new URL('/.well-known/openid-configuration', issuer.issuer),
          )
        ).json(),
      );
    const jwksFile = join(directory, 'jwks.json');
    const uiOIDCConfig = join(directory, 'ui-oidc.json');
    const sessionFile = join(directory, 'session.json');
    await Promise.all([
      writeFile(jwksFile, await (await fetch(discovery.jwks_uri)).text(), {
        mode: 0o600,
      }),
      writeFile(
        uiOIDCConfig,
        JSON.stringify({
          providerUrl: discovery.issuer,
          clientId: issuer.webClientId,
          clientSecret: webSecret,
          scopes: ['openid', 'offline_access', 'temporal'],
        }),
        { mode: 0o600 },
      ),
    ]);
    await using server = await startTemporalServer([namespace], {
      serverExecutable: binary,
      jwksFile,
      uiPort,
      uiOIDCConfig,
    });
    const login = execute(
      process.execPath,
      [
        operatorEntry,
        'auth',
        'login',
        '--issuer',
        discovery.issuer,
        '--client-id',
        issuer.clientId,
        '--address',
        server.address,
        '--scopes',
        'openid offline_access temporal',
        '--session-file',
        sessionFile,
        '--callback-port',
        String(callbackPort),
      ],
      { timeout: 20_000 },
    );
    assert.ok(login.child.stdout);
    const lines = createInterface({ input: login.child.stdout });
    try {
      const opening = (async () => {
        for await (const line of lines) {
          if (line.startsWith('http')) return new URL(line);
        }
        throw new Error('OIDC login did not display an authorization URL');
      })();
      const failedEarly = login.then(() => {
        throw new Error('OIDC login exited before authorization');
      });
      const authorization = await Promise.race([opening, failedEarly]);
      assert.equal(
        authorization.searchParams.get('code_challenge_method'),
        'S256',
      );
      assert.ok(authorization.searchParams.get('nonce'));
      const wrongState = new URL(callback);
      wrongState.search = 'state=wrong&code=unexpected';
      assert.equal((await fetch(wrongState)).status, 400);
      const response = await authorizationRedirect(authorization, callback);
      assert.equal((await fetch(response)).status, 200);
      await login;
    } catch (error) {
      if (login.child.exitCode === null) login.child.kill('SIGTERM');
      await Promise.allSettled([login]);
      throw error;
    } finally {
      lines.close();
    }
    const { stdout: status } = await execute(process.execPath, [
      operatorEntry,
      'auth',
      'status',
      '--session-file',
      sessionFile,
    ]);
    assert.equal(
      z.object({ subject: z.string() }).parse(JSON.parse(status)).subject,
      'fixture-user',
    );
    assert.doesNotMatch(status, /access_token|refresh_token/);

    if (process.platform !== 'win32') {
      const linkedSession = join(directory, 'linked-session.json');
      await symlink(sessionFile, linkedSession);
      const statusFor = (path: string) =>
        execute(process.execPath, [
          operatorEntry,
          'auth',
          'status',
          '--session-file',
          path,
        ]);
      await assert.rejects(
        statusFor(linkedSession),
        /could not use the configured OIDC session/,
      );
      await chmod(sessionFile, 0o644);
      try {
        await assert.rejects(
          statusFor(sessionFile),
          /could not use the configured OIDC session/,
        );
      } finally {
        await chmod(sessionFile, 0o600);
      }
    }

    const flags = [
      '--address',
      server.address,
      '--namespace',
      namespace,
      '--context',
      'oidc',
      '--receipt-directory',
      join(directory, 'receipts'),
      '--oidc-session-file',
      sessionFile,
    ];
    const cli = cliInvoker(flags);
    const mcp = await mcpInvoker(flags);
    try {
      const workflowId = `${namespace}-workflow`;
      const started = await cli('workflow.start', {
        namespace,
        workflowId,
        requestId: randomUUID(),
        workflowType: 'probeWorkflow',
        taskQueue: `${namespace}-offline`,
        arguments: { encoding: 'application', values: [] },
      });
      assert.equal(started.error, null);
      const runId = started.target.runId;
      assert.ok(runId);
      const describe = {
        selector: {
          kind: 'workflow-execution',
          connectionId: 'oidc',
          namespace,
          workflowId,
          runId,
        },
      };

      const expired = sessionSchema.parse(
        JSON.parse(await readFile(sessionFile, 'utf8')),
      );
      const previousToken = expired.token.access_token;
      expired.token.expiry = new Date(0).toISOString();
      await writeFile(sessionFile, JSON.stringify(expired));
      const refreshed = await Promise.all([
        mcp.invoke('workflow.describe', describe),
        cli('workflow.describe', describe),
      ]);
      assert.deepEqual(
        refreshed.map(({ error }) => error),
        [null, null],
      );
      const current = sessionSchema.parse(
        JSON.parse(await readFile(sessionFile, 'utf8')),
      );
      assert.ok(current.token.access_token !== previousToken);
      const connection = await Connection.connect({
        address: server.address,
        apiKey: current.token.access_token,
        tls: false,
        interceptors: [],
      });
      try {
        const read = await fixtureTransport(
          new Client({ connection }),
          namespace,
        ).execute(workflowOperations.describe, {
          selector: {
            ...describe.selector,
            kind: 'workflow-execution',
            connectionId: 'fixture',
          },
        });
        assert.equal(read.execution.runId, runId);
      } finally {
        await connection.close();
      }

      const cookies = new Map<string, string>();
      const webStart = new URL('/auth/sso?returnUrl=/', uiBase);
      const webAuthorization = await fetch(webStart, { redirect: 'manual' });
      updateCookies(cookies, webAuthorization);
      const webResponse = await authorizationRedirect(
        redirected(webAuthorization, webStart),
        webCallback,
        cookies,
      );
      const signedIn = await fetch(webResponse, {
        redirect: 'manual',
        headers: { cookie: cookieHeader(cookies) },
      });
      assert.equal(redirected(signedIn, webResponse).href, uiBase.href);
      updateCookies(cookies, signedIn);
      const uiWorkflow = new URL(
        `/api/v1/namespaces/${namespace}/workflows/${workflowId}`,
        uiBase,
      );
      const session = webTokens(cookies);
      const uiRead = await fetch(uiWorkflow, {
        headers: {
          cookie: cookieHeader(cookies),
          authorization: `Bearer ${session.AccessToken}`,
          'authorization-extras': session.IDToken,
        },
      });
      assert.equal(uiRead.status, 200);

      const webRefresh = await fetch(new URL('/auth/refresh', uiBase), {
        headers: { cookie: cookieHeader(cookies) },
      });
      assert.equal(webRefresh.status, 200);
      updateCookies(cookies, webRefresh);
      assert.ok(webTokens(cookies).AccessToken !== session.AccessToken);

      current.token.expiry = new Date(0).toISOString();
      current.token.refresh_token = 'invalid-fixture-refresh-token';
      await writeFile(sessionFile, JSON.stringify(current));
      assert.equal(
        (await mcp.invoke('workflow.describe', describe)).error?.code,
        'UNAUTHENTICATED',
      );
      await execute(process.execPath, [
        operatorEntry,
        'auth',
        'logout',
        '--session-file',
        sessionFile,
      ]);
      assert.equal(
        (await mcp.invoke('workflow.describe', describe)).error?.code,
        'UNAUTHENTICATED',
      );

      await using host = createLocalOperatorHost({
        oidc: {
          fixture: {
            sessionFile,
            issuer: discovery.issuer,
            clientId: issuer.clientId,
            address: server.address,
            scopes: ['openid', 'offline_access', 'temporal'],
            callbackPort,
          },
        },
      });
      const scope = {
        connectionId: 'fixture',
        authorizationKey: 'oidc-host-fixture',
      };
      const executor = createOperationExecutor(
        installHostOperations(host.handlers),
      );
      async function call(operation: typeof hostOperations.authStatus) {
        const result = await executor.execute(
          operation.descriptor.id,
          { preset: 'fixture' },
          scope,
          { principal: 'tester', scope, authorize: () => 'allowed' },
        );
        assert.ok(result.ok);
        return operation.output.parse(result.data);
      }
      const initiated = await call(hostOperations.authLogin);
      assert.equal(initiated.state, 'unauthenticated');
      assert.ok(initiated.authorizationUrl);
      const completed = host.waitForLogin?.('fixture');
      const redirect = await authorizationRedirect(
        new URL(initiated.authorizationUrl),
        callback,
      );
      assert.equal((await fetch(redirect)).status, 200);
      await completed;
      assert.equal(
        (await call(hostOperations.authStatus)).state,
        'authenticated',
      );
      assert.equal(
        (await call(hostOperations.authLogout)).state,
        'unauthenticated',
      );
      assert.equal(
        (await call(hostOperations.authStatus)).state,
        'unauthenticated',
      );
    } finally {
      await mcp.close();
    }
  } finally {
    await issuer.close();
    await rm(directory, { recursive: true, force: true });
  }
}

await verifyOIDC();
console.log(
  'Verified OIDC browser login, Temporal JWT authorization, refresh, and logout through the CLI, MCP, gateway, and bundled Web UI.',
);

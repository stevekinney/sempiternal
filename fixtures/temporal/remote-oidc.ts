import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { createInterface } from 'node:readline';
import { getCACertificates, setDefaultCACertificates } from 'node:tls';
import { InterceptingCall, status } from '@grpc/grpc-js';
import { getRequestListener } from '@hono/node-server';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Connection, type ConnectionOptions } from '@temporalio/client';
import { createMcpGateway, type McpHttpAuditEvent } from 'sempiternal-mcp';
import { successSchema, workflowOperations } from 'sempiternal-web';
import { z } from 'zod';
import {
  authorizationRedirect,
  issueFixtureToken,
  startOidcFixture,
} from '../oidc/provider.ts';
import { operatorEntry } from '../../tooling/temporal-server.ts';
import { createFixtureCertificate, withTlsForwarder } from './tls-forwarder.ts';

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

function redirected(response: Response, path: URL) {
  assert.ok(response.status >= 300 && response.status < 400);
  const location = response.headers.get('location');
  assert.ok(location);
  return new URL(location, path);
}

type RemoteOidcOptions = {
  binary: string;
  directory: string;
  namespace: string;
  workflowId: string;
  runId: string;
  readTemporalToken(): Promise<string>;
  uiPort: number;
  uiOIDCConfig: string;
};

async function assertUi(
  options: RemoteOidcOptions,
  address: string,
  serverName: string,
  ca: string,
  identity: { cert: string; key: string },
) {
  const { namespace, workflowId, runId } = options;
  const uiBase = new URL(`http://127.0.0.1:${options.uiPort}/`);
  const webCallback = new URL('/auth/sso/callback', uiBase);
  const child = spawn(
    process.execPath,
    [
      operatorEntry,
      'ui',
      'start',
      '--address',
      address,
      '--namespace',
      namespace,
      '--port',
      String(options.uiPort),
      '--oidc-config',
      options.uiOIDCConfig,
      '--tls',
      '--tls-ca-path',
      ca,
      '--tls-cert-path',
      identity.cert,
      '--tls-key-path',
      identity.key,
      '--tls-server-name',
      serverName,
      '--shutdown-on-stdin-close',
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  );
  const lines = createInterface({ input: child.stdout });
  const exited = once(child, 'close');
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(20_000) }),
      exited.then(([code]) => {
        throw new Error(
          `Standalone UI exited before readiness with code ${code}`,
        );
      }),
    ]);
    assert.equal(new URL(JSON.parse(line).uiUrl).href, uiBase.href);
    assert.equal((await fetch(new URL('/healthz', uiBase))).status, 200);

    // A gateway read with an envelope: the Temporal UI's own protocol, not the Go UI's /api/v1.
    const gateway = new URL('/temporal/local', uiBase);
    const describe = (sessionKey: string, cookie: string) =>
      fetch(gateway, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: uiBase.origin,
          cookie,
        },
        body: JSON.stringify({
          version: 1,
          operation: 'workflow.describe',
          context: { connectionId: 'local', authorizationKey: sessionKey },
          input: {
            selector: {
              kind: 'workflow-execution',
              connectionId: 'local',
              namespace,
              workflowId,
              runId,
            },
          },
        }),
      });
    const signedOut = (await (
      await describe('signed-out', 'temporal-ui-session=signed-out')
    ).json()) as { ok: boolean; error?: { code: string } };
    assert.equal(signedOut.error?.code, 'UNAUTHENTICATED');

    const cookies = new Map<string, string>();
    const webStart = new URL('/auth/sso?returnUrl=/connections', uiBase);
    const webAuthorization = await fetch(webStart, { redirect: 'manual' });
    updateCookies(cookies, webAuthorization);
    const authorization = redirected(webAuthorization, webStart);
    assert.ok(authorization.searchParams.get('code_challenge'));
    assert.equal(
      authorization.searchParams.get('code_challenge_method'),
      'S256',
    );
    const webResponse = await authorizationRedirect(
      authorization,
      webCallback,
      cookies,
    );

    // A callback whose state this browser did not start is refused and signs nobody in.
    const forged = new URL(webResponse);
    forged.searchParams.set('state', 'forged');
    const refused = await fetch(forged, {
      redirect: 'manual',
      headers: { cookie: cookieHeader(cookies) },
    });
    assert.equal(refused.status, 400);
    assert.equal(
      refused.headers
        .getSetCookie()
        .some((entry) => entry.startsWith('temporal-ui-session=')),
      false,
    );

    const signedIn = await fetch(webResponse, {
      redirect: 'manual',
      headers: { cookie: cookieHeader(cookies) },
    });
    assert.equal(signedIn.status, 200);
    assert.match(await signedIn.text(), /url=\/connections"/);
    updateCookies(cookies, signedIn);
    const sessionKey = cookies.get('temporal-ui-session');
    assert.ok(sessionKey);

    // Temporal requires a JWT here, so this read succeeds only if the signed-in session's access
    // token reached it as the bearer.
    const read = (await (
      await describe(sessionKey, cookieHeader(cookies))
    ).json()) as { ok: boolean; data?: unknown; error?: unknown };
    assert.ok(read.ok, JSON.stringify(read.error));
    assert.match(JSON.stringify(read.data), new RegExp(runId));
  } finally {
    lines.close();
    child.stdin.end();
    await exited;
  }
  assert.deepEqual(await exited, [0, null]);
}

async function assertGateway(
  options: RemoteOidcOptions,
  address: string,
  tls: NonNullable<ConnectionOptions['tls']>,
  httpsIdentity: { key: Buffer; cert: Buffer },
) {
  let handle: (request: Request) => Promise<Response> = async () =>
    new Response(null, { status: 503 });
  const listener = createServer(
    httpsIdentity,
    getRequestListener((request) => handle(request), {
      overrideGlobalObjects: false,
    }),
  );
  const listening = once(listener, 'listening');
  listener.listen(0, '127.0.0.1');
  await listening;
  const addressInfo = listener.address();
  assert.ok(addressInfo && typeof addressInfo !== 'string');
  const resource = new URL(`https://127.0.0.1:${addressInfo.port}/mcp`);
  const defaultCAs = getCACertificates('default');
  setDefaultCACertificates([...defaultCAs, httpsIdentity.cert]);
  try {
    const issuer = await startOidcFixture({
      tls: httpsIdentity,
      mcpResource: resource,
    });
    try {
      const metadata = z
        .object({ issuer: z.url(), jwks_uri: z.url() })
        .parse(
          await (
            await fetch(
              new URL('/.well-known/openid-configuration', issuer.issuer),
            )
          ).json(),
        );
      const mcpToken = await issueFixtureToken(
        issuer,
        resource.href,
        'workflow:read',
      );
      const temporalToken = await options.readTemporalToken();
      assert.ok(mcpToken !== temporalToken);
      const audit: McpHttpAuditEvent[] = [];
      let upstreamCalls = 0;
      let usedOnlyTemporalCredential = true;
      await using gateway = await createMcpGateway({
        resource: resource.href,
        issuer: metadata.issuer,
        jwks: new URL(metadata.jwks_uri),
        temporal: {
          address,
          tls,
          apiKey: temporalToken,
          interceptors: [
            (configuration, next) =>
              new InterceptingCall(next(configuration), {
                start(metadata, callback, proceed) {
                  upstreamCalls++;
                  const authorization = metadata.get('authorization');
                  usedOnlyTemporalCredential &&=
                    authorization.length === 1 &&
                    authorization[0] === `Bearer ${temporalToken}`;
                  proceed(metadata, callback);
                },
              }),
          ],
        },
        connectionId: 'oidc-remote',
        namespace: options.namespace,
        grants: {
          'workflow:read': {
            operations: ['workflow.describe'],
            namespaces: [options.namespace],
          },
        },
        audit: (event) => audit.push(event),
      });
      handle = gateway.handle;
      const unauthorized = await fetch(resource, {
        headers: { authorization: `Bearer ${temporalToken}` },
      });
      assert.equal(unauthorized.status, 401);
      const metadataUrl = new URL(
        '/.well-known/oauth-protected-resource/mcp',
        resource,
      );
      assert.equal(
        unauthorized.headers.get('www-authenticate'),
        `Bearer resource_metadata="${metadataUrl.href}"`,
      );
      assert.equal(
        (await (await fetch(metadataUrl)).json()).resource,
        resource.href,
      );
      for (const apiKey of [undefined, mcpToken]) {
        const wrong = Connection.lazy({
          address,
          tls,
          apiKey,
          interceptors: [],
        });
        try {
          await assert.rejects(
            wrong.workflowService.describeWorkflowExecution({
              namespace: options.namespace,
              execution: {
                workflowId: options.workflowId,
                runId: options.runId,
              },
            }),
            (error: unknown) => {
              const code = (error as { code?: number }).code;
              return (
                code === status.PERMISSION_DENIED ||
                code === status.UNAUTHENTICATED
              );
            },
          );
        } finally {
          await wrong.close();
        }
      }
      const client = new McpClient({
        name: 'remote-oidc-fixture',
        version: '1',
      });
      try {
        await client.connect(
          new StreamableHTTPClientTransport(resource, {
            requestInit: { headers: { authorization: `Bearer ${mcpToken}` } },
          }),
        );
        const result = await client.callTool({
          name: 'temporal_workflow_describe',
          arguments: {
            selector: {
              kind: 'workflow-execution',
              connectionId: 'oidc-remote',
              namespace: options.namespace,
              workflowId: options.workflowId,
              runId: options.runId,
            },
          },
        });
        assert.equal(
          workflowOperations.describe.output.parse(
            successSchema.parse(result.structuredContent).data,
          ).execution.runId,
          options.runId,
        );
      } finally {
        await client.close();
      }
      assert.ok(upstreamCalls > 1);
      assert.ok(usedOnlyTemporalCredential);
      assert.ok(
        audit.some(
          (event) =>
            event.type === 'operation' &&
            event.phase === 'finish' &&
            event.outcome === 'success',
        ),
      );
      const serialized = JSON.stringify(audit);
      assert.ok(
        !serialized.includes(mcpToken) && !serialized.includes(temporalToken),
      );
    } finally {
      await issuer.close();
    }
  } finally {
    setDefaultCACertificates(defaultCAs);
    listener.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      listener.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

type IdentityFiles = { cert: string; key: string };
type TemporalTlsFrontend = {
  address: string;
  serverName: string;
  ca: string;
  ui: IdentityFiles;
  gateway: IdentityFiles;
};

/** Run the same standalone UI and MCP checks against a directly reachable mTLS frontend. */
export async function verifyRemoteOidcAtFrontend(
  options: RemoteOidcOptions,
  frontend: TemporalTlsFrontend,
) {
  const https = await createFixtureCertificate(options.directory, '127.0.0.1');
  await assertGateway(
    options,
    frontend.address,
    {
      serverRootCACertificate: await readFile(frontend.ca),
      serverNameOverride: frontend.serverName,
      clientCertPair: {
        crt: await readFile(frontend.gateway.cert),
        key: await readFile(frontend.gateway.key),
      },
    },
    { cert: await readFile(https.cert), key: await readFile(https.key) },
  );
  await assertUi(
    options,
    frontend.address,
    frontend.serverName,
    frontend.ca,
    frontend.ui,
  );
}

/** Verify the embedded server through a test-owned mTLS listener. */
export async function verifyRemoteOidc(
  options: RemoteOidcOptions & { address: string },
) {
  const serverName = 'remote-oidc.fixture.test';
  const [server, ui, gateway] = await Promise.all([
    createFixtureCertificate(options.directory, serverName),
    createFixtureCertificate(options.directory, 'ui-client.fixture.test'),
    createFixtureCertificate(options.directory, 'mcp-client.fixture.test'),
  ]);
  await withTlsForwarder(
    options.address,
    {
      key: await readFile(server.key),
      cert: await readFile(server.cert),
      ca: [await readFile(ui.cert), await readFile(gateway.cert)],
      requestCert: true,
      rejectUnauthorized: true,
    },
    (address) =>
      verifyRemoteOidcAtFrontend(options, {
        address,
        serverName,
        ca: server.cert,
        ui,
        gateway,
      }),
  );
}

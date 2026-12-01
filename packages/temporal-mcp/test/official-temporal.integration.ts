import assert from 'node:assert/strict';
import { execFile, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { createInterface } from 'node:readline';
import { setTimeout } from 'node:timers/promises';
import { promisify } from 'node:util';
import { InterceptingCall } from '@grpc/grpc-js';
import { Client as McpClient } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { Client, Connection } from '@temporalio/client';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { failureSchema, successSchema } from 'temporal-web';
import { startTemporalServer } from 'temporal-web/testing/server';
import {
  operatorEntry,
  toolkitExecutable,
} from '../../../tooling/temporal-server.js';
import { createMcpGateway, type McpHttpAuditEvent } from '../src/index.js';

const execute = promisify(execFile);
const docker = async (...args: string[]) =>
  (await execute('docker', args)).stdout.trim();
const prefix = `sempiternal-official-${randomUUID().slice(0, 12)}`;
const serverName = `${prefix}-server`;
const uiName = `${prefix}-ui`;
const namespace = 'default';
const resource = 'https://operator.example/mcp';
const issuer = 'https://identity.example';
const temporalToken = 'fixture-temporal-service-credential';

async function until<T>(label: string, read: () => Promise<T>) {
  const deadline = AbortSignal.timeout(30_000);
  let lastError: unknown;
  while (!deadline.aborted) {
    try {
      return await read();
    } catch (error) {
      lastError = error;
      await setTimeout(250);
    }
  }
  throw new Error(`Timed out waiting for ${label}.`, { cause: lastError });
}

async function availablePort() {
  const reservation = createServer().listen(0, '127.0.0.1');
  await once(reservation, 'listening');
  const address = reservation.address();
  assert.ok(address && typeof address !== 'string');
  reservation.close();
  await once(reservation, 'close');
  return address.port;
}

/** Reads a workflow through the official Temporal UI's HTTP API. */
async function assertUiRead(base: string, workflowId: string) {
  await until(base, async () => {
    const response = await fetch(
      `${base}/api/v1/namespaces/${namespace}/workflows/${workflowId}`,
      {
        signal: AbortSignal.timeout(2000),
      },
    );
    const body = await response.text();
    assert.equal(response.status, 200, body);
    assert.match(body, new RegExp(workflowId));
  });
}

/** Reads a workflow through the Temporal UI app's gateway, with the session its first page issues. */
async function assertGatewayUiRead(base: string, workflowId: string) {
  await until(base, async () => {
    const page = await fetch(`${base}/connections`, {
      signal: AbortSignal.timeout(2000),
    });
    const session = page.headers
      .getSetCookie()
      .map((entry) => entry.split(';', 1)[0] ?? '')
      .find((entry) => entry.startsWith('temporal-ui-session='));
    assert.ok(session);
    const response = await fetch(`${base}/temporal/local`, {
      method: 'POST',
      signal: AbortSignal.timeout(2000),
      headers: {
        'content-type': 'application/json',
        origin: base,
        cookie: session,
      },
      body: JSON.stringify({
        version: 1,
        operation: 'workflow.describe',
        context: {
          connectionId: 'local',
          authorizationKey: session.slice('temporal-ui-session='.length),
        },
        input: {
          selector: {
            kind: 'workflow-chain',
            connectionId: 'local',
            namespace,
            workflowId,
          },
        },
      }),
    });
    const body = await response.text();
    assert.equal(response.status, 200, body);
    assert.match(body, /"ok":true/);
    assert.match(body, new RegExp(workflowId));
  });
}

async function assertStandaloneUi(address: string, workflowId: string) {
  const port = await availablePort();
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
      String(port),
      '--shutdown-on-stdin-close',
    ],
    { stdio: ['pipe', 'pipe', 'inherit'] },
  );
  const exited = once(child, 'close');
  const lines = createInterface({ input: child.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, 'line', { signal: AbortSignal.timeout(20_000) }),
      exited.then(([code]) => {
        throw new Error(`UI exited before readiness with code ${code}`);
      }),
    ]);
    const { uiUrl } = JSON.parse(line);
    assert.equal(uiUrl, `http://127.0.0.1:${port}`);
    await assertGatewayUiRead(uiUrl, workflowId);
  } finally {
    lines.close();
    child.stdin.end();
    await exited;
  }
  assert.deepEqual(await exited, [0, null]);
}

async function assertGateway(
  address: string,
  workflowId: string,
  runId: string,
) {
  const key = await generateKeyPair('ES256');
  const jwk = await exportJWK(key.publicKey);
  const audit: McpHttpAuditEvent[] = [];
  const upstream: unknown[] = [];
  await using gateway = await createMcpGateway({
    resource,
    issuer,
    jwks: { keys: [jwk] },
    temporal: {
      address,
      tls: false,
      apiKey: temporalToken,
      interceptors: [
        (options, next) =>
          new InterceptingCall(next(options), {
            start(metadata, listener, proceed) {
              upstream.push(...metadata.get('authorization'));
              proceed(metadata, listener);
            },
          }),
      ],
    },
    connectionId: 'official-temporal',
    namespace,
    grants: {
      'workflow:read': {
        operations: ['workflow.describe'],
        namespaces: [namespace],
      },
      'elsewhere:read': {
        operations: ['workflow.describe'],
        namespaces: ['elsewhere'],
      },
    },
    audit: (event) => audit.push(event),
  });
  const metadataUrl =
    'https://operator.example/.well-known/oauth-protected-resource/mcp';
  const discovery = await gateway.handle(new Request(metadataUrl));
  assert.deepEqual(await discovery.json(), {
    resource,
    authorization_servers: [issuer],
    scopes_supported: ['workflow:read', 'elsewhere:read'],
    bearer_methods_supported: ['header'],
  });
  const mint = (scope: string, audience = resource, expiration = '5m') =>
    new SignJWT({ scope })
      .setProtectedHeader({ alg: 'ES256' })
      .setSubject('operator')
      .setIssuer(issuer)
      .setAudience(audience)
      .setExpirationTime(expiration)
      .sign(key.privateKey);
  const wrongAudience = await mint('workflow:read', 'https://temporal.example');
  const expired = await mint('workflow:read', resource, '1 second ago');
  for (const token of [undefined, temporalToken, wrongAudience, expired]) {
    const response = await gateway.handle(
      new Request(resource, {
        headers: token ? { authorization: `Bearer ${token}` } : {},
      }),
    );
    assert.equal(response.status, 401);
    assert.equal(
      response.headers.get('www-authenticate'),
      `Bearer resource_metadata="${metadataUrl}"`,
    );
  }

  const selector = {
    kind: 'workflow-execution',
    connectionId: 'official-temporal',
    namespace,
    workflowId,
    runId,
  };
  const grants = ['elsewhere:read', 'workflow:read'];
  const tokens = await Promise.all(grants.map((scope) => mint(scope)));
  for (const [index, token] of tokens.entries()) {
    const mcp = new McpClient({ name: 'official-temporal', version: '1' });
    try {
      await mcp.connect(
        new StreamableHTTPClientTransport(new URL(resource), {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
          fetch: (url, init) => gateway.handle(new Request(url, init)),
        }),
      );
      const result = await mcp.callTool({
        name: 'temporal_workflow_describe',
        arguments: { selector },
      });
      if (index === 0) {
        assert.equal(
          failureSchema.parse(result.structuredContent).error.code,
          'FORBIDDEN',
        );
      } else {
        assert.equal(
          (
            successSchema.parse(result.structuredContent).data as {
              status: string;
            }
          ).status,
          'running',
        );
        const mutation = await mcp.callTool({
          name: 'temporal_workflow_terminate',
          arguments: {
            execution: selector,
            reason: 'must not dispatch',
          },
        });
        assert.equal(
          failureSchema.parse(mutation.structuredContent).error.code,
          'FORBIDDEN',
        );
      }
    } finally {
      await mcp.close();
    }
  }
  assert.ok(upstream.length > 0);
  assert.ok(upstream.every((value) => value === `Bearer ${temporalToken}`));
  const completed = audit.flatMap((event) =>
    event.type === 'operation' && event.phase === 'finish' ? [event] : [],
  );
  assert.ok(
    completed.some(
      (event) =>
        event.operation === 'workflow.describe' && event.outcome === 'success',
    ),
  );
  assert.ok(
    completed.some(
      (event) =>
        event.code === 'FORBIDDEN' && event.outcome === 'not-dispatched',
    ),
  );
  for (const event of completed) {
    assert.ok(
      audit.some(
        (entry) =>
          entry.type === 'operation' &&
          entry.phase === 'start' &&
          entry.requestId === event.requestId,
      ),
    );
    assert.ok(
      audit.some(
        (entry) =>
          entry.type === 'request' && entry.requestId === event.requestId,
      ),
    );
  }
  assert.equal(
    audit.filter((event) => event.type === 'request' && event.status === 401)
      .length,
    4,
  );
  const serialized = JSON.stringify(audit);
  for (const secret of [...tokens, temporalToken, workflowId, runId])
    assert.ok(!serialized.includes(secret));
}

await docker('network', 'create', prefix);
try {
  await docker(
    'run',
    '--detach',
    '--name',
    serverName,
    '--network',
    prefix,
    '--publish',
    '127.0.0.1::7233',
    'temporalio/temporal:1.7.0',
    'server',
    'start-dev',
    '--headless',
    '--ip',
    '0.0.0.0',
  );
  const address = await docker('port', serverName, '7233/tcp');
  const connection = await until('official Temporal gRPC', () =>
    Connection.connect({ address, connectTimeout: 1000 }),
  );
  try {
    const workflowId = `official-temporal-${randomUUID()}`;
    const client = new Client({ connection, namespace });
    const workflow = await client.workflow.start('RemoteProbe', {
      workflowId,
      taskQueue: 'remote-probe',
    });
    const { runId } = await workflow.describe();
    await docker(
      'run',
      '--detach',
      '--name',
      uiName,
      '--network',
      prefix,
      '--publish',
      '127.0.0.1::8080',
      '--env',
      `TEMPORAL_ADDRESS=${serverName}:7233`,
      'temporalio/ui:2.56.1',
    );
    const uiAddress = await docker('port', uiName, '8080/tcp');
    const executable = toolkitExecutable();
    await assertUiRead(`http://${uiAddress}`, workflowId);
    await assertGateway(address, workflowId, runId);
    await assertStandaloneUi(address, workflowId);
    assert.equal((await workflow.describe()).status.name, 'RUNNING');
    const serverExecutable = await executable;
    await using embedded = await startTemporalServer({
      configuration: { uiPort: 0 },
      serverExecutable,
      async seed({ client }) {
        await client.workflow.start('HeadlessProbe', {
          workflowId,
          taskQueue: 'embedded-probe',
        });
      },
    });
    assert.equal(embedded.uiUrl, undefined);
    await assertStandaloneUi(embedded.address, workflowId);

    console.log(
      'Verified the official headless Temporal container, separate official and Sempiternal UIs, and scoped remote MCP.',
    );
  } finally {
    await connection.close();
  }
} finally {
  const containers = await docker(
    'ps',
    '--all',
    '--filter',
    `network=${prefix}`,
    '--format',
    '{{.Names}}',
  );
  if (containers) await docker('rm', '--force', ...containers.split('\n'));
  await docker('network', 'rm', prefix);
}

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { failureSchema, hostOperations, successSchema } from 'sempiternal-web';
import {
  createHttpHandler,
  createOperationExecutor,
  installOperation,
} from 'sempiternal-web/server';
import {
  createMcpHttpHandler,
  startMcpHttpServer,
  type McpHttpAuditEvent,
} from '../src/mcp-http.js';

test('remote MCP authenticates each request and applies the host policy before starting a server', async () => {
  const scope = { connectionId: 'remote', authorizationKey: 'fixture' };
  let started = 0;
  const operation = installOperation(hostOperations.serverStart, async () => {
    started += 1;
    return { state: 'running' as const, endpoint: '127.0.0.1:7233' };
  });
  const operations = [operation];
  await using server = await startMcpHttpServer({
    operator: { operations, executor: createOperationExecutor(operations) },
    namespace: 'default',
    allowedOrigins: ['https://operator.example'],
    authenticate(request) {
      const token = request.headers.get('authorization');
      if (token !== 'Bearer operator' && token !== 'Bearer reader') return;
      return {
        principal: token,
        scope,
        authorize: () =>
          token === 'Bearer operator' ? 'allowed' : 'forbidden',
      };
    },
  });
  const endpoint = new URL(server.url);
  const call = (headers?: HeadersInit) => fetch(endpoint, { headers });
  assert.equal((await call()).status, 401);
  assert.equal(
    (
      await call({
        authorization: 'Bearer operator',
        origin: 'https://foreign.example',
      })
    ).status,
    403,
  );
  assert.equal((await call({ authorization: 'Bearer operator' })).status, 405);
  assert.equal((await fetch(new URL('/temporal', endpoint))).status, 404);

  for (const token of ['reader', 'operator']) {
    const mcp = new Client({ name: 'remote-test', version: '1.0.0' });
    try {
      await mcp.connect(
        new StreamableHTTPClientTransport(endpoint, {
          requestInit: { headers: { authorization: `Bearer ${token}` } },
        }),
      );
      assert.deepEqual(
        (await mcp.listTools()).tools.map(({ name }) => name),
        ['temporal_host_server_start'],
      );
      const reply = await mcp.callTool({
        name: 'temporal_host_server_start',
        arguments: { preset: 'development' },
      });
      if (token === 'reader') {
        assert.equal(reply.isError, true);
        assert.equal(
          failureSchema.parse(reply.structuredContent).error.code,
          'FORBIDDEN',
        );
        assert.equal(started, 0);
      } else {
        assert.deepEqual(successSchema.parse(reply.structuredContent).data, {
          state: 'running',
          endpoint: '127.0.0.1:7233',
        });
        assert.equal(started, 1);
      }
    } finally {
      await mcp.close();
    }
  }
});

test('a Web gateway mounts MCP beside its normal operation route', async () => {
  const scope = { connectionId: 'gateway', authorizationKey: 'fixture' };
  const operation = installOperation(hostOperations.serverStatus, async () => ({
    state: 'closed' as const,
  }));
  const operations = [operation];
  const operator = {
    operations,
    executor: createOperationExecutor(operations),
  };
  const authenticate = () => ({
    principal: 'gateway-user',
    scope,
    authorize: () => 'allowed' as const,
  });
  const origin = 'https://gateway.example';
  const web = createHttpHandler({
    executor: operator.executor,
    authenticate,
    origin,
  });
  const mcp = createMcpHttpHandler({
    operator,
    authenticate,
    namespace: 'default',
  });
  const route = (request: Request) =>
    new URL(request.url).pathname === '/mcp' ? mcp(request) : web(request);
  const input = { preset: 'development' };
  const webReply = await route(
    new Request(origin + '/temporal', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        version: 1,
        operation: hostOperations.serverStatus.descriptor.id,
        input,
        context: scope,
      }),
    }),
  );
  const client = new Client({ name: 'gateway-test', version: '1.0.0' });
  try {
    await client.connect(
      new StreamableHTTPClientTransport(new URL(origin + '/mcp'), {
        fetch: (url, init) => route(new Request(url, init)),
      }),
    );
    const reply = await client.callTool({
      name: 'temporal_host_server_status',
      arguments: input,
    });
    assert.deepEqual(reply.structuredContent, await webReply.json());
  } finally {
    await client.close();
  }
});

test('MCP bounds concurrent requests and correlates sanitized audit records', async () => {
  const pending = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const audit: McpHttpAuditEvent[] = [];
  const operations = [
    installOperation(hostOperations.serverStatus, async () => ({
      state: 'closed' as const,
    })),
  ];
  const handler = createMcpHttpHandler({
    operator: { operations, executor: createOperationExecutor(operations) },
    namespace: 'default',
    maxConcurrentRequests: 1,
    resourceMetadataUrl:
      'https://example.test/.well-known/oauth-protected-resource/mcp',
    audit: (event) => audit.push(event),
    async authenticate() {
      entered.resolve();
      await pending.promise;
      return undefined;
    },
  });
  const request = () =>
    new Request('https://example.test/mcp', {
      headers: { authorization: 'Bearer confidential' },
    });
  const first = handler(request());
  await entered.promise;
  try {
    const busy = await handler(request());
    assert.equal(busy.status, 429);
    assert.equal(busy.headers.get('retry-after'), '1');
    assert.equal(audit[0]?.requestId, busy.headers.get('x-request-id'));
  } finally {
    pending.resolve();
  }
  const unauthorized = await first;
  assert.equal(unauthorized.status, 401);
  assert.equal(audit[1]?.requestId, unauthorized.headers.get('x-request-id'));
  assert.doesNotMatch(JSON.stringify(audit), /confidential/);
});

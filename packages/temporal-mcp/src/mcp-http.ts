import { getRequestListener } from '@hono/node-server';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { readJson } from 'temporal-web/http';
import type {
  RequestContext,
  createTemporalOperator,
} from 'temporal-web/server';
import { createOperatorMcpServer } from './operator-mcp.js';

export type McpHttpHandlerOptions = {
  operator: Pick<
    ReturnType<typeof createTemporalOperator>,
    'operations' | 'executor'
  >;
  namespace: string;
  authenticate(
    request: Request,
  ): RequestContext | undefined | Promise<RequestContext | undefined>;
  allowedOrigins?: readonly string[];
  maxBodyBytes?: number;
};

/** Serve the host's installed tools at /mcp over stateless Streamable HTTP. */
export function createMcpHttpHandler(options: McpHttpHandlerOptions) {
  const origins = new Set(
    options.allowedOrigins?.map((origin) => new URL(origin).origin),
  );
  const { executor, operations } = options.operator;
  return async (request: Request): Promise<Response> => {
    if (new URL(request.url).pathname !== '/mcp')
      return new Response(null, { status: 404 });
    const origin = request.headers.get('origin');
    if (origin !== null && !origins.has(origin))
      return new Response(null, {
        status: 403,
        headers: { 'cache-control': 'no-store' },
      });
    const context = await options.authenticate(request);
    if (
      !context ||
      context.revocation?.aborted ||
      (context.expiresAt !== undefined && context.expiresAt <= Date.now())
    )
      return new Response(null, {
        status: 401,
        headers: { 'www-authenticate': 'Bearer', 'cache-control': 'no-store' },
      });
    if (request.method !== 'POST')
      return new Response(null, {
        status: 405,
        headers: { allow: 'POST', 'cache-control': 'no-store' },
      });
    if (
      request.headers.get('content-type')?.split(';')[0]?.trim() !==
      'application/json'
    )
      return new Response(null, {
        status: 415,
        headers: { 'cache-control': 'no-store' },
      });
    let parsedBody: unknown;
    try {
      parsedBody = await readJson(request, options.maxBodyBytes ?? 1_048_576);
    } catch {
      return new Response(null, {
        status: 400,
        headers: { 'cache-control': 'no-store' },
      });
    }
    const server = createOperatorMcpServer(
      operations,
      (id, input, signal) =>
        executor.execute(id, input, context.scope, context, { signal }),
      options.namespace,
    );
    const transport = new WebStandardStreamableHTTPServerTransport({
      enableJsonResponse: true,
    });
    try {
      await server.connect(transport);
      const response = await transport.handleRequest(request, { parsedBody });
      response.headers.set('cache-control', 'no-store');
      return response;
    } finally {
      await server.close();
    }
  };
}

/** Bind the authenticated MCP handler to loopback on a dedicated HTTP port. */
export async function startMcpHttpServer(
  options: McpHttpHandlerOptions & { port?: number },
) {
  const listener = getRequestListener(createMcpHttpHandler(options), {
    overrideGlobalObjects: false,
  });
  const server = createServer(
    { requestTimeout: 10_000, headersTimeout: 10_000 },
    listener,
  );
  const listening = once(server, 'listening');
  server.listen(options.port ?? 0, '127.0.0.1');
  await listening;
  const address = server.address();
  if (!address || typeof address === 'string')
    throw new Error('Missing MCP HTTP address.');
  let closing: Promise<void> | undefined;
  const close = () =>
    (closing ??= new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    }));
  return {
    url: `http://127.0.0.1:${address.port}/mcp`,
    close,
    [Symbol.asyncDispose]: close,
  };
}

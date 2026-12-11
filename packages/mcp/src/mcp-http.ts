import { randomUUID } from 'node:crypto';
import { getRequestListener } from '@hono/node-server';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import { readJson } from 'sempiternal-web/http';
import type {
  RequestContext,
  createTemporalOperator,
} from 'sempiternal-web/server';
import { createOperatorMcpServer } from './operator-mcp.js';

type McpHttpAuditFields =
  | { type: 'request'; status: number; principal?: string }
  | {
      type: 'operation';
      phase: 'start' | 'finish';
      principal: string;
      operation: string;
      outcome?: string;
      code?: string;
    };

/** Audit events omit credentials, inputs, and operation results. */
export type McpHttpAuditEvent = McpHttpAuditFields & {
  requestId: string;
  at: string;
};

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
  maxConcurrentRequests?: number;
  audit?: (event: McpHttpAuditEvent) => void;
  resourceMetadataUrl?: string;
};

/** Serve the host's installed tools at /mcp over stateless Streamable HTTP. */
export function createMcpHttpHandler(options: McpHttpHandlerOptions) {
  const origins = new Set(
    options.allowedOrigins?.map((origin) => new URL(origin).origin),
  );
  const { executor, operations } = options.operator;
  const maxBodyBytes = options.maxBodyBytes ?? 1_048_576;
  const maxConcurrentRequests = options.maxConcurrentRequests ?? 32;
  if (
    ![maxBodyBytes, maxConcurrentRequests].every(
      (limit) => Number.isSafeInteger(limit) && limit > 0,
    )
  )
    throw new Error('MCP request limits must be positive integers.');
  let active = 0;
  return async (request: Request): Promise<Response> => {
    if (new URL(request.url).pathname !== '/mcp')
      return new Response(null, { status: 404 });
    const requestId = randomUUID();
    const audit = (event: McpHttpAuditFields) =>
      options.audit?.({ ...event, requestId, at: new Date().toISOString() });
    let principal: string | undefined;
    const respond = (status: number, headers: Record<string, string> = {}) =>
      new Response(null, {
        status,
        headers: { 'cache-control': 'no-store', ...headers },
      });
    const dispatch = async () => {
      const origin = request.headers.get('origin');
      if (origin !== null && !origins.has(origin)) return respond(403);
      const context = await options.authenticate(request);
      if (
        !context ||
        context.revocation?.aborted ||
        (context.expiresAt !== undefined && context.expiresAt <= Date.now())
      )
        return respond(401, {
          'www-authenticate': options.resourceMetadataUrl
            ? `Bearer resource_metadata="${options.resourceMetadataUrl}"`
            : 'Bearer',
        });
      principal = context.principal;
      if (request.method !== 'POST') return respond(405, { allow: 'POST' });
      if (
        request.headers.get('content-type')?.split(';')[0]?.trim() !==
        'application/json'
      )
        return respond(415);
      let parsedBody: unknown;
      try {
        parsedBody = await readJson(request, maxBodyBytes);
      } catch {
        return respond(400);
      }
      const server = createOperatorMcpServer(
        operations,
        async (id, input, signal) => {
          audit({
            type: 'operation',
            phase: 'start',
            principal: context.principal,
            operation: id,
          });
          let result;
          try {
            result = await executor.execute(id, input, context.scope, context, {
              signal,
            });
          } catch (error) {
            audit({
              type: 'operation',
              phase: 'finish',
              principal: context.principal,
              operation: id,
              outcome: 'unknown',
              code: 'INTERNAL',
            });
            throw error;
          }
          audit(
            result.ok
              ? {
                  type: 'operation',
                  phase: 'finish',
                  principal: context.principal,
                  operation: id,
                  outcome: 'success',
                }
              : {
                  type: 'operation',
                  phase: 'finish',
                  principal: context.principal,
                  operation: id,
                  outcome: result.error.outcome,
                  code: result.error.code,
                },
          );
          return result;
        },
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
    let response: Response;
    if (active >= maxConcurrentRequests) {
      response = respond(429, { 'retry-after': '1' });
    } else {
      active++;
      try {
        response = await dispatch();
      } catch {
        response = respond(500);
      } finally {
        active--;
      }
    }
    response.headers.set('x-request-id', requestId);
    audit({ type: 'request', status: response.status, principal });
    return response;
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

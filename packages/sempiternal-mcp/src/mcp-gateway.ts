import { Client, type ConnectionOptions } from '@temporalio/client';
import { createHash } from 'node:crypto';
import {
  createLocalJWKSet,
  createRemoteJWKSet,
  jwtVerify,
  type JSONWebKeySet,
} from 'jose';
import {
  connectTemporalConnection,
  createTemporalOperator,
  type TemporalOperatorOptions,
} from 'sempiternal-web/server';
import { createMcpHttpHandler, type McpHttpAuditEvent } from './mcp-http.js';

/** One OAuth scope grants exact operation IDs on selected resources. */
export type McpScopeGrant = {
  operations: readonly string[];
  namespaces?: readonly string[];
  connection?: boolean;
};

export type McpGatewayOptions = {
  resource: string;
  issuer: string;
  jwks: URL | JSONWebKeySet;
  temporal: ConnectionOptions;
  connectionId: string;
  namespace: string;
  grants: Readonly<Record<string, McpScopeGrant>>;
  audit(event: McpHttpAuditEvent): void;
  operator?: TemporalOperatorOptions;
  allowedOrigins?: readonly string[];
  maxBodyBytes?: number;
  maxConcurrentRequests?: number;
};

function httpsUrl(value: string) {
  const url = new URL(value);
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw new Error(
      'MCP gateway URLs must be HTTPS URLs without credentials, query strings, or fragments.',
    );
  return url;
}

/** Own a Temporal connection and serve an audience-bound MCP resource with deny-by-default authorization. */
export async function createMcpGateway(options: McpGatewayOptions) {
  const resource = httpsUrl(options.resource);
  httpsUrl(options.issuer);
  if (resource.pathname !== '/mcp')
    throw new Error('The MCP resource path must be /mcp.');
  const metadata = new URL(
    '/.well-known/oauth-protected-resource/mcp',
    resource,
  );
  const jwks =
    options.jwks instanceof URL
      ? createRemoteJWKSet(httpsUrl(options.jwks.href))
      : createLocalJWKSet(options.jwks);
  const grants = new Map(
    Object.entries(options.grants).map(([scope, grant]) => [
      scope,
      {
        operations: new Set(grant.operations),
        namespaces: new Set(grant.namespaces),
        connection: grant.connection ?? false,
      },
    ]),
  );
  const connection = await connectTemporalConnection({
    interceptors: [],
    ...options.temporal,
  });
  try {
    const client = new Client({ connection, namespace: options.namespace });
    const operator = createTemporalOperator(
      client,
      options.operator ?? { identity: 'mcp-gateway' },
    );
    const handler = createMcpHttpHandler({
      operator,
      namespace: options.namespace,
      audit: options.audit,
      resourceMetadataUrl: metadata.href,
      allowedOrigins: options.allowedOrigins,
      maxBodyBytes: options.maxBodyBytes,
      maxConcurrentRequests: options.maxConcurrentRequests,
      async authenticate(request) {
        const token = /^Bearer (\S+)$/i.exec(
          request.headers.get('authorization') ?? '',
        )?.[1];
        if (!token || token.length > 8192) return;
        try {
          const { payload } = await jwtVerify(token, jwks, {
            issuer: options.issuer,
            audience: resource.href,
            requiredClaims: ['sub', 'exp'],
          });
          if (
            !payload.sub ||
            (payload.scope !== undefined &&
              typeof payload.scope !== 'string') ||
            payload.exp === undefined
          )
            return;
          const permissions = (payload.scope ?? '')
            .split(/\s+/)
            .flatMap((scope) => grants.get(scope) ?? []);
          const principal = JSON.stringify([options.issuer, payload.sub]);
          return {
            principal,
            expiresAt: payload.exp * 1000,
            scope: {
              connectionId: options.connectionId,
              authorizationKey: createHash('sha256')
                .update(token)
                .digest('hex'),
            },
            authorize({ operation, resource }) {
              return permissions.some(
                (grant) =>
                  grant.operations.has(operation.id) &&
                  (resource.kind === 'connection'
                    ? grant.connection
                    : 'namespace' in resource &&
                      grant.namespaces.has(resource.namespace)),
              )
                ? 'allowed'
                : 'forbidden';
            },
          };
        } catch {
          return undefined;
        }
      },
    });
    let closing: Promise<void> | undefined;
    const close = () =>
      (closing ??= (async () => {
        try {
          await options.operator?.host?.close?.();
        } finally {
          await connection.close();
        }
      })());
    return {
      handle(request: Request) {
        const url = new URL(request.url);
        if (url.origin !== resource.origin)
          return Promise.resolve(new Response(null, { status: 404 }));
        if (url.pathname === metadata.pathname) {
          if (request.method !== 'GET')
            return Promise.resolve(
              new Response(null, { status: 405, headers: { allow: 'GET' } }),
            );
          return Promise.resolve(
            Response.json({
              resource: resource.href,
              authorization_servers: [options.issuer],
              scopes_supported: [...grants.keys()],
              bearer_methods_supported: ['header'],
            }),
          );
        }
        return handler(request);
      },
      close,
      [Symbol.asyncDispose]: close,
    };
  } catch (error) {
    await connection.close();
    throw error;
  }
}

# Temporal MCP

`sempiternal-mcp` serves typed Temporal operations over MCP over STDIO or Streamable HTTP. It uses the same connection profiles, credential files, and operation schemas as `sempiternal mcp`.

Install the local archives with `npm install ./sempiternal-mcp-0.1.0.tgz ./sempiternal-web-0.1.0.tgz`. Point the MCP client at the resulting `node_modules/.bin/sempiternal-mcp` executable. For example, use `sempiternal-mcp --profile development` when both the executable and profiles are available to your client. The server connects to the Temporal endpoint in that profile.

## Commands

| Command | Behavior |
| --- | --- |
| `sempiternal-mcp` | Start the STDIO server. Use `--profile` and `--profiles-file` to select a connection, or supply `--address`, `--namespace`, `--context`, and `--tls` directly. Cluster-scoped tools require `--cluster`. |
| `sempiternal-mcp configuration` | Print JSON launch configuration for the standalone executable. It omits credential paths by default. Pass `--include-credential-paths` to include the file references for a trusted client. Credential values stay in their files. |
| `sempiternal-mcp check` | Start a child server, verify the MCP handshake and Workflow Start schemas, and run the Temporal connection diagnostics. An unhealthy report exits with status 1. |
| `sempiternal-mcp --help` | List the supported flags. |

The standalone launcher uses the same profile and connection settings as `sempiternal mcp`. [Profiles and configuration](../../cli/README.md#connection-profiles-and-doctor) · [Operation and MCP tool reference](../../documentation/operator-reference.md)

| Option | Use |
| --- | --- |
| `--profile`, `--profiles-file` | Select a named connection and optionally the file that defines it. |
| `--address`, `--namespace`, `--context`, `--cluster` | Set the frontend address, namespace, connection ID, or explicit cluster scope. |
| `--tls`, `--tls-ca-path`, `--tls-server-name` | Enable TLS and optionally set a private CA or the name used to verify the frontend certificate. |
| `--tls-cert-path`, `--tls-key-path` | Supply the client certificate and key for mTLS. |
| `--bearer-token-file`, `--oidc-session-file` | Authenticate the upstream Temporal connection with a token file or saved OIDC session. |
| `--codec-endpoint`, `--codec-bearer-token-file` | Configure the optional Codec Server and its own credential. |
| `--module` | Load trusted operator options from a module on the host. |
| `--receipt-directory`, `--views-directory`, `--artifacts-directory` | Set host-owned storage locations for receipts, saved views, and evidence artifacts. |
| `--timeout` | Set the operation or readiness deadline, such as `15s`. |
| `--include-credential-paths` | Include credential file references in `configuration` output. This option applies only to `configuration`. |
| `--help` | Print launcher usage and options. |

STDIO reserves standard output for MCP messages. Use standard error for host logs. The `configuration` and `check` commands emit a JSON document and exit.

Use `temporal_host_server_start` with `{ "preset": "development" }` after the trusted operator module explicitly installs that preset. Set `options.configuration` on the preset to use the host's `temporal.config.yaml`. The MCP client selects the preset by name. [Host setup](../../cli/README.md#host-managed-commands)

`temporal_task_queue_diagnose` returns structured findings, cited samples, and typed follow-up inputs. Pass the queue's connection ID, namespace, and name. Select a task type or use the default separate Workflow and Activity inspections. `temporal_incident_capture` accepts `includeQueueDiagnosis: true` to preserve a snapshot. `temporal_task_queue_telemetry` and `temporal_worker_fleet_prepare` and `temporal_worker_fleet_apply` appear in discovery when enabled through a trusted host module. Fleet apply requires a signed plan and explicit digest confirmation.

Use `temporal_connection_capabilities` to check proposed calls and `temporal_connection_status` for one bounded observation. Repeat status calls to monitor the selected resources. A host with durable receipts or saved views also exposes `temporal_receipt_inspect_write`, `temporal_view_export`, and `temporal_view_import`.

## Streamable HTTP

Enable the standalone listener with `sempiternal server start --mcp-port PORT --mcp-token-file PATH` or mount `createMcpHttpHandler` at `/mcp` alongside the Web gateway's operation handler. Both use the same tool contracts as STDIO. See the [CLI listener setup](../../cli/README.md#serve-remote-mcp-over-http).

```ts
import { createMcpHttpHandler } from 'sempiternal-mcp';
import { createHttpHandler } from 'sempiternal-web/server';

const operations = createHttpHandler({
  executor: operator.executor,
  origin,
  authenticate,
});
const mcp = createMcpHttpHandler({
  operator,
  namespace,
  authenticate: authenticateMcpRequest,
});

export function handleRequest(request: Request) {
  return new URL(request.url).pathname === '/mcp'
    ? mcp(request)
    : operations(request);
}
```

`createMcpHttpHandler` requires the host's operator, namespace, and a per-request authenticator that returns the authorized `RequestContext`. Configure `allowedOrigins` for trusted browser origins when needed. Requests with no Origin header still require authentication. `maxBodyBytes` bounds incoming JSON and defaults to 1 MiB. `maxConcurrentRequests` defaults to 32. Pass `audit` to record sanitized events and `resourceMetadataUrl` to advertise an OAuth resource metadata document your host serves. The endpoint uses stateless Streamable HTTP with JSON responses.

`startMcpHttpServer` takes the same options and an optional `port`, binds to loopback, and returns `url`, `close()`, and asynchronous disposal. Mount `createMcpHttpHandler` directly if your gateway already manages HTTPS and the server lifecycle.

## Deploy the MCP gateway

Use `createMcpGateway` to own a Temporal SDK connection and expose a protected MCP resource. Mount its `handle` function at both `/mcp` and `/.well-known/oauth-protected-resource/mcp` on your HTTPS gateway. Pass a Fetch request whose URL uses the configured public origin when running behind a proxy. The gateway returns the resource metadata and advertises it in the bearer challenge. It verifies JWT signature, issuer, audience, expiration, and subject on each MCP request. Your identity provider issues the tokens and publishes its OAuth discovery metadata.

```ts
import { createMcpGateway } from 'sempiternal-mcp';

const gateway = await createMcpGateway({
  resource: 'https://operator.example.com/mcp',
  issuer: 'https://identity.example.com',
  jwks: new URL('https://identity.example.com/.well-known/jwks.json'),
  temporal: {
    address: 'temporal.internal:7233',
    tls: true,
    apiKey: process.env.TEMPORAL_SERVICE_TOKEN,
  },
  connectionId: 'production',
  namespace: 'orders',
  grants: {
    'workflow:read': {
      operations: ['workflow.describe', 'history.page'],
      namespaces: ['orders'],
    },
  },
  audit(event) {
    process.stdout.write(JSON.stringify(event) + '\n');
  },
});
```

Call `gateway.close()` at shutdown or use asynchronous disposal. `McpGatewayOptions.temporal` accepts SDK connection options, including a host-owned API key or mTLS credentials. The MCP token stays at the gateway. `jwks` accepts an HTTPS URL or a public JWK set, and `operator` can install explicitly opted-in host capabilities.

Map each JWT `scope` value to an `McpScopeGrant`. Grants allow exact operation IDs and namespaces. Set `connection: true` for an explicitly approved connection-scoped operation. Missing grants deny dispatch. Grant write and host commands independently from read commands.

Send `McpHttpAuditEvent` records to your audit sink. Records include a request ID, timestamp, authenticated principal when available, HTTP status, and operation outcomes. They omit tokens, request arguments, and results. Use a sink that accepts records synchronously. Operation dispatch requires its start record to be accepted. Set `maxBodyBytes` and `maxConcurrentRequests` for the expected load. Defaults are 1 MiB and 32 in-flight requests per handler, with HTTP 429 when the concurrency limit is reached. Apply per-identity rate limits and store audit records at your deployment boundary.

The `pnpm test:oidc` integration runs MCP discovery and a Workflow Describe over HTTPS with an OIDC-issued token for the MCP resource. The gateway reaches the JWT-protected Temporal frontend over mTLS with its own Temporal credential. The fixture verifies that neither endpoint accepts the other's token and that audit records omit both credentials.

Run `pnpm test:official-oidc` with a local Docker daemon to run the same checks against the official Temporal Server container. This fixture connects directly to the container's native mTLS frontend and enforces the configured Temporal JWT audience. The standalone UI and HTTPS MCP gateway run outside the container. The default OIDC CI job uses the embedded server.

Use the [remote deployment guide](../../documentation/integration.md#remote-deployment) to check the four connection paths before exposing the UI and MCP gateway through your own ingress.

## `sempiternal-mcp`

| Export | Behavior |
| --- | --- |
| `createMcpGateway`, `McpGatewayOptions`, `McpScopeGrant`, `McpHttpAuditEvent` | Serve an OAuth-protected MCP resource with a separately configured Temporal connection, scoped grants, and structured audit events. |
| `createMcpHttpHandler`, `McpHttpHandlerOptions` | Mount a Fetch handler on an existing HTTP host. Supply its operator, namespace, and per-request authentication policy. Set request size, concurrency, allowed origins, and an audit callback independently. |
| `startMcpHttpServer` | Start the same handler on an ephemeral or configured loopback port. Use its returned `url` for local connections and call `close()` or use asynchronous disposal at shutdown. |
| `serveConfiguredOperator` | Start the process STDIO server using a resolved connection profile and shared Temporal operator options. The promise settles when the session ends. |
| `operatorConnectionFlags`, `OperatorCommandFlags`, `operatorCommandConfiguration`, `resolveOperatorCommandConnection` | Parse the common launcher flags with Node’s `parseArgs`, resolve the named connection, and map the host options for a Temporal operator session. |
| `runMcpBootstrap`, `McpLauncher` | Write launch configuration or run the readiness probe for a launcher command and entry point. The helper returns the process exit code. |
| `operatorToolName`, `operatorToolDescription` | Derive an MCP tool name and its description from the shared Temporal operation contract. |

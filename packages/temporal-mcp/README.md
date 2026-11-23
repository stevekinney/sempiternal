# Temporal MCP

`temporal-mcp` serves typed Temporal operations over MCP over STDIO or Streamable HTTP. It uses the same connection profiles, credential files, and operation schemas as `temporal mcp`.

Install the local archives with `npm install ./temporal-mcp-0.1.0.tgz ./temporal-web-0.1.0.tgz`. Point the MCP client at the resulting `node_modules/.bin/temporal-mcp` executable. For example, use `temporal-mcp --profile development` when both the executable and profiles are available to your client. The server connects to the Temporal endpoint in that profile.

## Commands

| Command | Behavior |
| --- | --- |
| `temporal-mcp` | Start the STDIO server. Use `--profile` and `--profiles-file` to select a connection, or supply `--address`, `--namespace`, `--context`, and `--tls` directly. Cluster-scoped tools require `--cluster`. |
| `temporal-mcp configuration` | Print JSON launch configuration for the standalone executable. It omits credential paths by default. Pass `--include-credential-paths` to include the file references for a trusted client. Credential values stay in their files. |
| `temporal-mcp check` | Start a child server, verify the MCP handshake and Workflow Start schemas, and run the Temporal connection diagnostics. An unhealthy report exits with status 1. |
| `temporal-mcp --help` | List the supported flags. |

Both launchers support bearer token files, OIDC session files, and a Codec Server. For mutual TLS, use the same profile fields as the CLI or pass `--tls-cert-path`, `--tls-key-path`, and optional `--tls-ca-path` and `--tls-server-name` flags. Generated launch configuration omits TLS file paths unless you pass `--include-credential-paths`. Use `--module` to load trusted operator options, and `--receipt-directory`, `--views-directory`, or `--artifacts-directory` to configure host-owned storage. Set the deadline with `--timeout`, for example `15s`. See the [profiles and options guide](../../cli/README.md) and the [operation and MCP tool reference](../../documentation/operator-reference.md).

Use `temporal_host_server_start` with `{ "preset": "development" }` after the trusted operator module explicitly installs that preset. Set `options.configuration` on the preset to use the host's `temporal.config.yaml`. The MCP client selects the preset by name. [Host setup](../../cli/README.md#host-managed-commands)

`temporal_task_queue_diagnose` returns structured findings, cited samples, and typed follow-up inputs. Pass the queue's connection ID, namespace, and name. Select a task type or use the default separate Workflow and Activity inspections. `temporal_incident_capture` accepts `includeQueueDiagnosis: true` to preserve a snapshot. `temporal_task_queue_telemetry` and `temporal_worker_fleet_prepare` and `temporal_worker_fleet_apply` appear in discovery when enabled through a trusted host module. Fleet apply requires a signed plan and explicit digest confirmation.

Use `temporal_connection_capabilities` to check proposed calls and `temporal_connection_status` for one bounded observation. Repeat status calls to monitor the selected resources. A host with durable receipts or saved views also exposes `temporal_receipt_inspect_write`, `temporal_view_export`, and `temporal_view_import`.

## Streamable HTTP

Enable the standalone listener with `temporal server start --mcp-port PORT --mcp-token-file PATH` or mount `createMcpHttpHandler` at `/mcp` alongside the Web gateway's operation handler. Both use the same tool contracts as STDIO. See the [CLI listener setup](../../cli/README.md#serve-remote-mcp-over-http).

```ts
import { createMcpHttpHandler } from 'temporal-mcp';
import { createHttpHandler } from 'temporal-web/server';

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

`createMcpHttpHandler` requires the host's operator, namespace, and a per-request authenticator that returns the authorized `RequestContext`. Configure `allowedOrigins` for trusted browser origins when needed. Requests with no Origin header still require authentication. `maxBodyBytes` bounds incoming JSON and defaults to 1 MiB. The endpoint uses stateless Streamable HTTP with JSON responses.

`startMcpHttpServer` takes the same options and an optional `port`, binds to loopback, and returns `url`, `close()`, and asynchronous disposal. Mount `createMcpHttpHandler` directly if your gateway already manages HTTPS and the server lifecycle.

## `temporal-mcp`

| Export | Behavior |
| --- | --- |
| `serveConfiguredOperator` | Start the process STDIO server using a resolved connection profile and shared Temporal operator options. The promise settles when the session ends. |
| `operatorConnectionFlags`, `OperatorCommandFlags`, `operatorCommandConfiguration`, `resolveOperatorCommandConnection` | Parse the common launcher flags with Node’s `parseArgs`, resolve the named connection, and map the host options for a Temporal operator session. |
| `runMcpBootstrap`, `McpLauncher` | Write launch configuration or run the readiness probe for a launcher command and entry point. The helper returns the process exit code. |
| `operatorToolName`, `operatorToolDescription` | Derive an MCP tool name and its description from the shared Temporal operation contract. |

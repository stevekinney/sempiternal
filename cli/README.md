# Temporal CLI and MCP foundation

This Go executable runs a local Temporal server and implements `workflow.describe` and `workflow.start`. The CLI and STDIO MCP use the same operation catalog, validation, namespace scope, and handlers. The TypeScript gateway has independent handlers and uses the same Workflow contracts for parity checks.

## Build and run

Use the Go version in `cli/go.mod`. From the repository root, build into the ignored artifact directory.

```sh
mkdir -p artifacts
(cd cli && go build -o ../artifacts/temporal .)
./artifacts/temporal --help
./artifacts/temporal schema
```

The default target is `127.0.0.1:7233` in namespace `default` with context ID `local`. Set `--address`, `--namespace`, and `--context` explicitly when using another target. Use `--tls` for TLS with the system trust store. This foundation uses explicit connection flags and Temporal's built-in JSON payload representation. It has been verified against the repository's Temporal OSS 1.32.2 fixture.

```sh
./artifacts/temporal workflow describe --workflow-id order-42 --output json
./artifacts/temporal workflow describe --workflow-id order-42 --run-id 936ff03b-fb45-4d0c-b3c8-97266db720c1 --output json
./artifacts/temporal workflow start --workflow-id order-42 --workflow-type Order --task-queue orders --request-id order-42-start --arguments '["order-42"]' --output json
```

A Describe selector without a Run ID resolves the current Run. Describing a failed Workflow succeeds and reports the failure as the execution's status. A successful start acknowledges submission and returns the accepted Run ID. For nested options or already encoded payloads, use `--request-file` or `--input` with the request shape from `temporal schema`.

Launch STDIO MCP as a subprocess of an MCP client.

```sh
./artifacts/temporal mcp --address 127.0.0.1:7233 --namespace default --context local
```

The client can discover and call `temporal_workflow_describe` and `temporal_workflow_start`. Results use MCP structured content. Both tools run inside the configured namespace and context. Help and schema discovery work without a Temporal connection.

Both the CLI and STDIO MCP accept `--bearer-token-file PATH` for a host-issued Temporal access token. The file contains the token alone and is read for each operation. Keep it private and have the credential owner replace it atomically on refresh. Use `--tls` for remote addresses. Plaintext bearer requests are limited to literal loopback addresses. Authenticated start retries send the same request ID to Temporal so the current credential is checked.

## Sign in to an OIDC issuer

Register a public authorization-code client with your issuer and allow the loopback callback `http://127.0.0.1:<port>/oidc/callback`. Use `--callback-port` if the issuer requires a specific port. Configure the issuer to issue a Temporal access token with the audience and permissions expected by your Temporal Service.

```sh
./artifacts/temporal auth login --issuer https://identity.example.com --client-id temporal-cli --address temporal.example.com:7233 --tls --session-file ~/.config/temporal-toolkit/work.json
./artifacts/temporal workflow describe --address temporal.example.com:7233 --tls --namespace orders --workflow-id order-42 --oidc-session-file ~/.config/temporal-toolkit/work.json
./artifacts/temporal mcp --address temporal.example.com:7233 --tls --namespace orders --oidc-session-file ~/.config/temporal-toolkit/work.json
./artifacts/temporal auth status --session-file ~/.config/temporal-toolkit/work.json
./artifacts/temporal auth logout --session-file ~/.config/temporal-toolkit/work.json
```

Open the displayed URL in your browser. Login uses PKCE and verifies the ID token and callback nonce. The CLI stores the resulting credentials in the private session file. CLI and MCP refresh expired access tokens through the configured issuer and share the rotated session file. Use `--scopes` to request provider-specific Temporal scopes. `auth status` shows identity, target, and expiry. `auth logout` clears the local session and leaves the browser’s issuer session under the issuer’s control. Use the same address and TLS mode you chose at login.

## Start a local server

```sh
./artifacts/temporal server start
./artifacts/temporal server start --port 0 --namespace orders --database ./orders.sqlite
```

The command runs Temporal Server 1.32.2 in the foreground on loopback using SQLite. It uses port `7233` and namespace `default` unless you specify them. Use `--port 0` for an available port, repeat `--namespace` to provision multiple namespaces, and pass `--database` to keep state across restarts. Otherwise the command creates a temporary database and removes it at shutdown. Use `--ui-port 8233` to serve the bundled Web UI on loopback. Repeat `--dynamic-config-value KEY=YAML_VALUE` for inline settings or use `--dynamic-config-file PATH` for a Temporal YAML file with namespace constraints.

For scripts, read the first line of stdout as JSON. It contains `address` and `namespaces` after the gRPC health check and namespace lookups pass. When enabled, the ready Web UI URL appears as `uiUrl`. Server logs go to stderr. Send SIGINT or SIGTERM to stop the process. For a managed subprocess, pass `--shutdown-on-stdin-close` and keep a pipe to stdin open. Closing the write end requests graceful shutdown, including when the parent exits unexpectedly and the OS closes the pipe. The server discards any bytes sent to the pipe. Wait for the server process to exit before reopening its database.

Pass `--jwks-file PATH` to enable Temporal’s default JWT ClaimMapper and Authorizer on the local API. This option reads public keys from a local JWKS file. The server generates a separate in-memory mutual TLS identity for its internal RPCs. Use `--archive-directory PATH` to enable file-backed History and Visibility archival. Namespaces opt in individually, with `history` and `visibility` subdirectories as the default archive locations.

For Web UI sign-in, register a web client with callback `http://127.0.0.1:8233/auth/sso/callback`. Save the provider settings in a private file and start the server with `--ui-port 8233 --ui-oidc-config PATH`. The file accepts Temporal Web UI OIDC provider settings, such as:

```yaml
providerUrl: https://identity.example.com
clientId: temporal-web
scopes: [openid, profile, offline_access]
```

Supply `clientSecret` in that private file if the provider requires it. The Web UI forwards the issuer's access token to Temporal by default. To validate signed JWTs on the Temporal API itself, also supply `--jwks-file PATH` with that issuer's public JWKS. For ordinary local development, launch `server start` with the default configuration and connect without credential options.

## Start recovery

Start writes a local receipt before the RPC. The receipt binds the endpoint, effective target, request ID, and input fingerprint. It stores no application payload bytes. Confirmed acceptance records the Run ID separately and can be read back by repeating the same request.

An ambiguous start returns `UNKNOWN_OUTCOME`, the original request ID, and reconciliation guidance. Keep the receipt directory available across invocations with `--receipt-directory`. Describe the Workflow and use available evidence to correlate the Run to the original request. A Workflow ID alone cannot identify which start created a Run. Retry only if the operation's verified idempotency rules permit it, with the original target, arguments, and request ID.

## Contracts and verification

[The versioned Workflow contract](contracts/workflow-v1.json) is generated from the gateway schemas and shared with the Go dispatcher and MCP discovery. The contract covers typed operation data. The web gateway includes protocol-specific observations, and CLI and MCP include their result and receipt envelope. The parity fixture compares shared facts and checks actual Temporal state independently.

With the repository's pinned Node and pnpm versions and Go available, run:

```sh
(cd cli && go test ./...)
pnpm test:parity
```

The parity test builds the Go executable, starts one disposable Temporal server with its own `server start` command, and exercises real HTTP, CLI, and STDIO MCP calls. It checks exact versus chain reads, application and encoded payloads, accepted starts, and lost-response recovery. The recovery test verifies that only the original Run exists. After changes to gateway schemas, review the contract diff and regenerate with:

```sh
pnpm --filter temporal-gateway run build
pnpm --filter @temporal-toolkit/temporal-fixture exec tsx shared-contract.ts --write
```

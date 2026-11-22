# Sempiternal OSS operator tooling release notes

The CLI, STDIO MCP server, web gateway, Svelte resources, and TypeScript library share the same Temporal operations. The local development path uses the packaged Temporal Server and the TypeScript SDK. Ordinary local work and all ten evaluations run with no OIDC setup, model provider, or Temporal Cloud account.

- Discover commands offline through per-command help and shell completions. The generated reference lists CLI and MCP names, and the migration map records supported replacements and gaps. [Operator reference](operator-reference.md)
- Check capability evidence for proposed calls and watch selected queues and Runs with bounded NDJSON samples. [Status and capability commands](../cli/README.md#read-and-watch-project-status)
- Move saved views between project namespaces and enrich selected Visibility rows with exact-Run details. Inspect durable Update and batch receipts before reconciling with Temporal. [Release coverage](release-coverage.md#pre-ui-operator-contracts)
- Review reset, destructive, and bulk actions before applying them. `plan show` verifies a saved plan offline. `plan apply` requires the reviewed digest and rechecks current state. Temporal's native version checks protect writes where the RPC supports them. [Operator plans](../cli/README.md#review-destructive-and-bulk-actions)
- Move incident captures or replay corpora across a process boundary using bounded transfer and finalized artifact handles when the host enables it. The caller must explicitly include replayable History. [Artifact operations](../cli/README.md#transfer-incident-captures-and-replay-corpora)
- Connect to self-hosted Temporal Server `1.31.5` or newer within the tested feature matrix. The bundled development server runs `1.32.2`. [Compatibility](compatibility.md)
- Wait for exact Workflow results, inspect built-in Worker Queries and Run relationships, and reconcile receipts by their Temporal identities. A host can require a verified plan for specific destructive commands. [Operator guide](../cli/README.md)
- Review declarative changes to existing Temporal resources. Legacy routing is available when its server flags are enabled, and trusted modules can install namespace-scoped extension contracts. [Release coverage](release-coverage.md#pre-ui-operator-contracts)

## Verify a packaged install

From a source checkout, `pnpm test:installed-server` packs the CLI and the Linux server binary, then installs them and the pinned Temporal Worker SDK into a fresh Node container. `pnpm test:installed-server --host` runs the same walkthrough in an isolated install on the host with Go removed from the test `PATH`. The walkthrough starts a Server, runs a Workflow on a real Worker, watches the exact Run through the CLI, inspects and signals it through STDIO MCP, and verifies it completed. It also starts and seeds a separate Server through the public TypeScript harness and verifies shutdown.

See the [coverage report](release-coverage.md) for verification commands and supported behavior.

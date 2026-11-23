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

### Windows development with WSL 2

Open PowerShell as administrator and run `wsl --install -d Ubuntu` if you need a distribution. Restart Windows if prompted. Run `wsl --list --verbose` and confirm the distribution shows version `2`. Use Ubuntu's shell for Node, npm, and `sempiternal`. Keep the checkout and development data under your Linux home directory. [Install WSL](https://learn.microsoft.com/windows/wsl/install) · [Working across file systems](https://learn.microsoft.com/windows/wsl/filesystems)

Prepare the tarballs on a build host with Node, pnpm, and Go. Run `pnpm pack:local`, then run `pnpm pack:server --platform linux --architecture x64` for x64 or use `--architecture arm64` for arm64. In Ubuntu, `node -p process.arch` prints the architecture to match. Copy the `temporal-web`, `temporal-mcp`, `temporal-cli`, and matching `temporal-server-linux-*` tarballs into an `artifacts/` directory in a checkout at the same revision. [Build and install the server packages](../cli/README.md#start-a-local-server)

Run the smoke test in Ubuntu using the repository's pinned Linux Node version and its npm. The runner creates fresh install directories and uses the prebuilt packages.

```sh
uname -r
node --version
node tooling/test-installed-temporal-server.ts --host --artifacts-directory ./artifacts
```

Look for `ok 1 - packed CLI, SDK Worker, and MCP complete an exact Workflow Run`. The suite also verifies server seeding and shutdown through the library and a separate STDIO MCP install. Save the `wsl --list --verbose` and kernel output with the test result. The smoke test uses Node and npm inside WSL. Go and pnpm belong on the build host.

In GitHub Actions, open **WSL 2 smoke test** and select **Run workflow** once the workflow is on the default branch. The Ubuntu build job uploads the Linux x64 tarballs. The `windows-2025` job downloads them, installs Ubuntu 24.04 under WSL, and checks the WSL 2 kernel before running the packaged install. The workflow runs only on manual dispatch. [Workflow definition](../.github/workflows/wsl-smoke.yml) · [GitHub’s Windows runner image](https://github.com/actions/runner-images/blob/main/images/windows/Windows2025-Readme.md)

For day-to-day use, install the four tarballs into your Linux project and run `npx sempiternal server start --ui-port 8233` from Ubuntu. Open `http://localhost:8233` in a Windows browser. [Install command](../cli/README.md#start-a-local-server) · [WSL localhost forwarding](https://learn.microsoft.com/windows/wsl/networking#accessing-linux-networking-apps-from-windows-localhost)

See the [coverage report](release-coverage.md) for verification commands and supported behavior.

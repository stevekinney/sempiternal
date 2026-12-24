# <img src="documentation/sempiternal-logo.svg" alt="Sempiternal" width="290" height="64" />

This workspace contains a framework-independent web integration for self-hosted Temporal and Svelte 5 resources for building an operator interface. The applications under `fixtures/` exercise the public package surface. The [operator CLI and STDIO MCP](cli/README.md#shared-operator-commands) use the same TypeScript handlers as the web gateway.

The [browser playground](applications/playground/README.md) runs a bundled Workflow on real Temporal Server in a regular browser tab.

## Setup

Use the Node version in `.node-version`, the pnpm release in `package.json`, and the Go version in `cli/go.mod` for the embedded Temporal server.

```sh
npm install --global pnpm@12.21.0
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm verify
```

The [toolkit CLI](cli/README.md) starts the local development and fixture servers with `sempiternal server start`. The TypeScript CLI supervises an embedded Temporal executable built with Go. `pnpm test:parity` uses the same server command for HTTP, CLI, and STDIO MCP parity tests.

Run `pnpm test:agent-evaluation` to execute the operator recipes over STDIO MCP against a seeded Temporal server. The suite grades ten operator scenarios covering Workflow diagnostics and recovery, reset review, encoded payloads, replay, local profiles, and server capabilities. It runs locally with no model service or API key. Supply `--task` to isolate one case. [Operator recipes and agent evaluation](cli/README.md#operator-recipes-and-agent-evaluation)

For a standalone installation, pack the JavaScript packages with `pnpm pack:local` and the platform binary with `pnpm pack:server`. Both commands write tarballs to `artifacts/`. `pnpm test:installed-server` installs the CLI and platform binary in a fresh Node container without Go. It starts a real Workflow on an SDK Worker, inspects and signals the Run through STDIO MCP, verifies completion, and exercises startup, seeding, and shutdown through the public test harness. Linux installed-package CI uses the Node container. The macOS jobs pass `--host` to use an isolated install with Go removed from the test `PATH`. [Release notes](documentation/release-notes.md) · [Install and run the server](cli/README.md#start-a-local-server)

`pnpm test:temporal` runs a disposable server on loopback and provisions an owned namespace. `pnpm test:preview` enables the version-pinned Workflow Rules setting. `pnpm test:stress` exercises paginated history with bounded retention. `pnpm dev:temporal` starts a persistent loopback server with a repository-owned SQLite database. Run `pnpm dev:temporal --ui` to enable the bundled Web UI at `http://127.0.0.1:8233`. Add `--codec-key-file PATH` or `--codec-module PATH` to run the local Codec Server concurrently, or run `sempiternal codec start` on its own. See the [Codec Server commands](cli/README.md#run-a-codec-server).

Both `sempiternal server start` and `pnpm dev:temporal` read `temporal.config.yaml` from the working directory. Add a `persistence` block to use existing Temporal databases or pass `--persistence-config PATH` for a standalone file. See the [external persistence configuration](cli/README.md#use-an-external-persistence-store).

Run `pnpm test:service-auth` to verify JWT authentication, namespace-scoped principal attribution, and file-backed History and Visibility archival. The fixture starts the embedded Temporal server on loopback with generated signing keys and a temporary archive directory. Run `pnpm test:oidc` to verify issuer login and refresh with the CLI, STDIO MCP, gateway, and bundled Web UI. The default local server and toolkit clients can run without OIDC configuration.

Use `sempiternal doctor --profile NAME` to check a named connection and its codec. CLI and MCP read the same profiles file. Run `pnpm test:doctor` to exercise diagnostics and opted-in host controls against real local servers. [Profiles and doctor](cli/README.md#connection-profiles-and-doctor)

After `pnpm build`, run `pnpm --filter @temporal-toolkit/temporal-fixture test:temporal --profile standard --scenario activities` for the Activity scenarios. Use `--profile preview` to verify that standalone execution works when the operator and batch controls are disabled. Use `--scenario workflow-rules` to check rule administration in the preview profile and the disabled responses in standard. Use `--scenario task-issues` with standard to isolate Workflow Task failure and recovery.

Use `--scenario batch` with standard or preview to verify zero targets and stop a bounded Workflow batch after partial progress.

Use `--scenario schedules` with standard or preview to verify Schedule conflicts, pause and resume, timezone previews, overlap, and bounded backfill.

Use `--scenario namespace-administration` with standard or preview to verify namespace description and pagination, Search Attribute changes, exact-run deletion, and namespace deletion behind operator grants.

Use `--scenario workflow-lifecycle` with standard to verify Workflow pause, resume, and exact run relationships. The same scenario in preview verifies the disabled pause response.

Use `--scenario visibility` with standard to verify typed Search Attribute filters, counts, opaque pagination, and eventual index updates.

Use `--scenario workflow-streams` with standard to verify the opt-in SDK stream protocol, including cursor recovery and exact Continue-as-New boundaries.

Use `--scenario external-storage` with standard to verify SDK-created storage references and authorized lazy resolution with a local file-backed driver.

Use `--scenario taskqueue-fairness` in standard and preview to compare dispatch with fairness enabled and disabled. Use `--scenario worker-lifecycle` or `--scenario versioning` in standard to isolate registry shutdown observations or deployment routing and drainage.

Use `--scenario nexus` in standard or preview to verify endpoint changes and Workflow-attached operations across two namespaces. The preview profile also exercises standalone executions.

Use `--scenario approval` in standard to verify the durable approval protocol, and `--scenario held-update` to verify registered application messages and an Update that survives Worker replacement.

### Concurrent worktrees

Run the setup commands from each checkout so builds, fixtures and test data stay with that checkout. Each checkout has its own ports: the main checkout keeps the documented ones, and a linked Git worktree derives an offset from its own path, so `pnpm verify` and `pnpm test:browser` can run in two worktrees at the same time with no setup.

Two separate clones are both main checkouts, so give one of them an offset:

```sh
SEMPITERNAL_TEST_PORT_OFFSET=100 pnpm verify
```

The offset applies to the browser fixtures, both Temporal UI previews, and the live UI test's gRPC endpoint. Playwright and its teardown inherit the same offset. Each checkout has its own `.toolkit` data and test artifacts.

To run the development servers of several checkouts at once, start them with `node tooling/worktree/dev.ts start`, which gives each checkout its own Temporal and Vite ports and reports them with `status --json`. The [worktree lifecycle](documentation/worktree-lifecycle.md) covers creating worktrees, the port table and the server commands. For an isolated Workflow and Worker environment, use the [worktree development commands](cli/README.md#run-a-worktree-development-environment). They allocate the server port and derive the namespace from the checkout path.

### Saved fixtures

```sh
pnpm fixtures:seed --profile smoke
pnpm fixtures:verify --manifest /absolute/path/to/the/printed/manifest.json
pnpm test:fixtures:saved
```

The seed command runs the selected live scenarios and prints the path to the manifest beside its SQLite database. The saved verifier reopens that owned database, checks the probe's exact Run ID and terminal status, validates the recorded start fields and completion payload, and waits for the completed run to appear in Visibility. The full `pnpm verify` gate exercises that round trip and checks that a mismatched History expectation fails.

This excerpt shows the probe record from a smoke seed. The full manifest includes the pinned toolchain, namespace and queue ownership, probe creation inputs, and live scenario observations such as exact reset Run IDs, Update IDs, and replay bundle fingerprints. Each seed gets its own identifiers.

```json
{
  "version": 2,
  "profile": "smoke",
  "featureFlags": [],
  "probe": {
    "workflowId": "toolkit-21c4de83-6ff8-46af-83a1-22b6f6afbf93-probe",
    "runId": "01a1f649-c616-7372-ba50-a55c69c8de1c"
  },
  "expectedProbe": {
    "workflowStatus": "COMPLETED",
    "firstEventId": "1",
    "result": "complete"
  },
  "observations": {
    "probe": {
      "exactRunStatus": "COMPLETED",
      "firstEventId": "1",
      "closeEventId": "9",
      "visibilityIndexed": true
    }
  }
}
```

`pnpm test:consumers` builds and inspects the tarballs, checks browser import boundaries in isolated Svelte and Kit projects, and runs packaged Armorer tools against a local Temporal server.

## Packages

| Entry | Use |
| --- | --- |
| `sempiternal-web` | Operation descriptors, DTOs, references, history indexing, diagnostic evidence, and query presets |
| `sempiternal-web/http` | Scope-bound browser Fetch transport |
| `sempiternal-web/codecs` | Codec transport and explicit payload projections |
| `sempiternal-web/server` | Official SDK connection, allowlisted operation adapters, and application authorization |
| `sempiternal-web/server/replay` | Host-owned SDK replay against saved exact-run History |
| `sempiternal-web/server/worker` | Opt-in host for approved Activities in your own Worker under the Worker contract |
| `sempiternal` | Node CLI for operator commands, local server startup, and Codec Server hosting. Includes `sempiternal mcp`. |
| `sempiternal-mcp` | Standalone STDIO server and hosted Streamable HTTP gateway using the shared operator contracts |
| `temporal-toolset` | In-process Armorer tools for the installed operator catalog |
| `sempiternal-web/testing` | Deterministic transport fixtures |
| `sempiternal-web/testing/server` | Disposable embedded servers with per-test seeding, persistence, and async disposal |
| `temporal-svelte` | Read resources, workflow search, history, command tracking, and component-tree context |
| `temporal-svelte/attachments` | Resource leases and opt-in intersection paging |
| `temporal-svelte/kit` | URL, loader, and optional finite and live remote-query adapters |
| `temporal-svelte/kit/server` | Server-only conversion to SvelteKit action results |

The native `temporal-server-*` npm package templates live under [`distribution/`](distribution/). `pnpm pack:server` builds the executable and adds it to the platform tarball.

See the [Kit integration guide](documentation/integration.md#resource-ownership) for seeded finite queries and opt-in live queries with cursor recovery.

## Documentation

| I want to… | Start here |
| --- | --- |
| Run a local TypeScript Workflow, instrument an Activity, and recover an approval | [Native OSS quickstart](documentation/native-quickstart.md) |
| Call a model from a native Activity on a ChatGPT plan, shown with a simulated sign-in | [Plan usage example](documentation/native-quickstart.md#run-a-native-model-activity-on-a-chatgpt-plan) |
| Install the CLI, choose a profile, or run a local server | [CLI package](packages/cli/README.md) and [operator guide](cli/README.md) |
| Look up a command, CLI flag, or MCP tool name | [Generated operator reference](documentation/operator-reference.md) |
| Connect an MCP client over STDIO or deploy an HTTPS MCP resource | [MCP package](packages/mcp/README.md) |
| Give an agent Temporal tools in-process | [Armorer toolset package](packages/temporal-toolset/README.md) |
| Build a browser client, own a Node gateway, or seed a test server | [Web package API](packages/web/README.md) |
| Add finite reads, exact-run state, or live queries to a Svelte or Kit app | [Svelte package API](packages/temporal-svelte/README.md) |
| Connect a separately hosted UI and MCP gateway to authenticated Temporal | [Remote deployment and verification](documentation/integration.md#remote-deployment) |
| Run Temporal and a Worker in a browser tab | [Browser playground](applications/playground/README.md) |
| Check server requirements, API coverage, or release evidence | [Public API guide](documentation/api-reference.md), [compatibility matrix](documentation/compatibility.md), [RPC inventory](documentation/api-coverage.json), and [release coverage](documentation/release-coverage.md) |

Run `pnpm reference:generate` when you change the CLI catalog. `pnpm reference:check` compares the generated command reference with the built catalog. `pnpm test:consumers` checks that package READMEs ship in the tarballs and cover their public exports and operation families.

# Temporal Toolkit

This workspace contains a framework-independent web integration for self-hosted Temporal and Svelte 5 resources for building an operator interface. The applications under `fixtures/` exercise the public package surface.

## Setup

Use the Node version in `.node-version` and the pnpm release in `package.json`.

```sh
npm install --global pnpm@12.21.0
pnpm install --frozen-lockfile
pnpm exec playwright install chromium
pnpm verify
```

`pnpm test:temporal` runs a disposable server on loopback and provisions an owned namespace. `pnpm test:preview` enables the version-pinned Workflow Rules setting. `pnpm test:stress` exercises paginated history with bounded retention. `pnpm dev:temporal` starts a persistent loopback server with a repository-owned SQLite database. Pass `--ui` to enable the bundled UI.

Run `pnpm test:service-auth` with Docker running to verify authenticated Temporal Service requests and file archival. The profile boots a digest-pinned Server 1.32.2 image with the default JWT ClaimMapper and Authorizer, using only generated fixture credentials and a loopback port.

After `pnpm build`, run `pnpm --filter @temporal-toolkit/temporal-fixture test:temporal --profile standard --scenario activities` for the Activity scenarios. Use `--profile preview` to verify that standalone execution works when the operator and batch controls are disabled. Use `--scenario workflow-rules` to check rule administration in the preview profile and the disabled responses in standard. Use `--scenario task-issues` with standard to isolate Workflow Task failure and recovery.

Use `--scenario batch` with standard or preview to verify zero targets and stop a bounded Workflow batch after partial progress.

Use `--scenario schedules` with standard or preview to verify Schedule conflicts, pause and resume, timezone previews, overlap, and bounded backfill.

Use `--scenario workflow-lifecycle` with standard to verify Workflow pause, resume, and exact run relationships. The same scenario in preview verifies the disabled pause response.

Use `--scenario visibility` with standard to verify typed Search Attribute filters, counts, opaque pagination, and eventual index updates.

Use `--scenario workflow-streams` with standard to verify the opt-in SDK stream protocol, including cursor recovery and exact Continue-as-New boundaries.

Use `--scenario external-storage` with standard to verify SDK-created storage references and authorized lazy resolution with a local file-backed driver.

Use `--scenario taskqueue-fairness` in standard and preview to compare dispatch with fairness enabled and disabled. Use `--scenario worker-lifecycle` or `--scenario versioning` in standard to isolate registry shutdown observations or deployment routing and drainage.

Use `--scenario nexus` in standard or preview to verify endpoint changes and Workflow-attached operations across two namespaces. The preview profile also exercises standalone executions.

Use `--scenario approval` in standard to verify registered application messages and an Update that survives Worker replacement.

```sh
pnpm fixtures:seed --profile smoke
pnpm fixtures:verify --manifest /absolute/path/to/the/printed/manifest.json
pnpm test:consumers
```

The seed command verifies its live scenarios before shutdown and prints the saved manifest path. The verify command reopens that owned database and checks the probe's exact run and terminal state. `pnpm test:consumers` builds and inspects the tarballs, installs them in isolated plain Svelte and Kit projects, and verifies browser import boundaries.

## Packages

| Entry | Use |
| --- | --- |
| `temporal-web-core` | Operation descriptors, DTOs, references, history indexing, diagnostic evidence, and query presets |
| `temporal-web-core/http` | Scope-bound browser Fetch transport |
| `temporal-web-core/codecs` | Codec transport and explicit payload projections |
| `temporal-web-core/server` | Official SDK connection, allowlisted operation adapters, and application authorization |
| `temporal-web-core/testing` | Deterministic transport fixtures |
| `temporal-svelte` | Read resources, workflow search, history, command tracking, and component-tree context |
| `temporal-svelte/attachments` | Resource leases and opt-in intersection paging |
| `temporal-svelte/kit` | URL, loader, and optional finite and live remote-query adapters |
| `temporal-svelte/kit/server` | Server-only conversion to SvelteKit action results |

See the [Kit integration guide](docs/integration.md#resource-ownership) for seeded finite queries and opt-in live queries with cursor recovery.

See the [public API reference](docs/api-reference.md), [compatibility matrix](docs/compatibility.md), [RPC coverage](docs/api-coverage.json), and [product-update coverage](docs/release-coverage.md).

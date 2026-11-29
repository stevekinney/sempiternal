# Temporal UI build plan

This plan turns the 26-route prototype at `~/Developer/corvidae/tmp/temporal-ui-design` into a publishable page kit and a SvelteKit app, wired to the real gateway in `temporal-web` and `temporal-svelte`. It is written for executors who have no memory outside this file, the repository and git history. Every criterion is binary and every milestone ends with commands that must exit 0.

"The prototype" means the read-only directory above, and its approved version is 30.1: v30.1 is the single approved design for every page. It started equal to v29.3 and changed the shared components mostly through opt-in properties that default to the old behaviour (its change notes list each one), so no run page's own source differs and the run pages, which follow v29.3, read the same in v30.1. Three of its changes are not opt-in and reach pages built before M4: the plan review's failure line gains the space that was missing before the error code (every page that shows a failed plan: run actions, namespaces, clusters, Nexus endpoints, standalone activity and Nexus), `sample-capacity.ts` formats its clock in UTC (the task queue and worker pages only), and Executions' docked batch link carries `from=executions` and the count (a link change). The M4 pages (schedules, batches, task queues, workers, deployments, namespace settings and domain view) follow v30.1. Its location and version are pinned in `tooling/prototype-reference.json` (the directory, the version, a digest of its `src/` and `earlierVersions`, which lists 29.3). The frozen `src/` of v30.1 is committed at `documentation/temporal-ui/prototype-v30.1/src` and that of v29.3 stays committed beside it at `documentation/temporal-ui/prototype-v29.3/src` as history; the pin names v30.1 relative to the repository, so no check depends on a temporary directory (`TEMPORAL_UI_PROTOTYPE_DIRECTORY` still names another copy for one run). The pin is read through `tooling/prototype-reference.ts` by the snapshot tool (`tooling/snapshot-prototype-routes.ts`, which writes `packages/components/route-manifest.json` and the design rows from the route notes and the curated `tooling/prototype-coded-states.json`) and by the design-review checker (`tooling/check-design-review.ts`); the route manifest records `prototypeVersion`, and the checker fails on a prototype whose digest differs. The recorded reviews of M1 to M3 state "prototype version 29.3", which `earlierVersions` still accepts; `evidence/m4/design-review.md` and every later review state "prototype version 30.1", and the checker fails on any other stated version. Reviews made against v28 stay valid because v29.3 changed only the run pages and the shared rules recorded under "Shared rules". The M4 design rows that v30.1 added over v29.3 (a deleted schedule, a version that cannot be deleted yet) are in the manifest, and `node tooling/check-design-audit.ts --routes <M4 routes>` maps each to a spec. The kit is `packages/components/` (package `@temporal-toolkit/components`) and the app is `applications/temporal-ui/` (package `temporal-ui`). All paths are relative to the worktree `/Users/stevekinney/.agent-worktrees/claude/temporal-toolkit-ui` on branch `temporal-ui`. Nothing is written to `~/Developer/temporal-toolkit`, and no branch is ever switched.

## Review process

On 2026-11-28 the owner changed the review process: "I think we should just wait until the very end for my feedback and just try to get all of the milestones completed first." What follows applies from that date to every remaining milestone:

- No milestone, prototype round or shared pattern waits for the owner's sign-off. The build finishes M2 and goes straight on through M3, M4 and M5.
- When a choice would have waited for the owner, the build takes the recommended option, applies it, and records it in `documentation/temporal-ui/deferred-decisions.md` with what it affects and the alternative. The owner reviews that list, and the whole app, once at the end.
- The design-first step stays: a cold critique in the prototype (v29.3 for the run pages, v30.1 for M4; both are frozen under `documentation/temporal-ui/`), Agentic Engineering's review, and the surviving design rows becoming binary acceptance criteria. Only the owner's review is deferred.
- The quality bar stays: every gate runs, and nothing is skipped, suppressed or given a raised limit. Cinder gaps are still filed in COR.
- The owner's yes is still needed for anything irreversible or outward-facing: pushing `temporal-ui`, publishing Cinder, merging to `main`. Those wait for the end. M5-D's Cinder pin depends on a published Cinder release, so it may be the one criterion left open at the final review.

## Goals

- Implement every shipping prototype route as a real page that reads and writes through the gateway, never through sample data.
- Ship the pages as a kit (`packages/components/`) whose pages are self-contained, whose cross-links are optional, and whose routing and connection scope come from the host.
- Ship a SvelteKit app (`applications/temporal-ui/`) that assembles the kit, hosts the gateway for several connections under local trust, and adds a persistent connection switcher and namespace switcher to the shell.
- Launch it two ways: the app replaces the Go `ui-server` behind the CLI's existing `--ui` flag (reimplementing OIDC callback handling and `/healthz`), and a standalone `temporal ui` command points the same app at any server.
- Consume Cinder from local source with a `link:` dependency during development, then pin a newly published Cinder version at the end.
- Build only what the prototype draws. Commands named in route notes but not drawn are listed under "Needs design before build" and are not built.

### Route accounting

The prototype's `src/routes.ts` has 26 route ids. They split as follows, and every acceptance script uses this exact accounting.

- `design`: the prototype's explanatory page. It has no pattern, no reads and no gateway behavior. It does not ship as a route. Its principles are carried as acceptance criteria (see "Design principles as criteria"). This is reported to the user for confirmation because the request said "all 26 pages".
- `root`: ships as a server-side redirect with the rules in M1. It has no kit page. On 2026-11-25 the owner changed the rules: with exactly one connection, `/` goes to that connection's namespaces (`/connections/<id>/namespaces`) whenever it cannot go to a single namespace, including when the namespace list fails or is slow, and Temporal's own `temporal-system` namespace does not count toward "one namespace". Only no connection or several connections lead to the `/connections` chooser. Prototype version 26 records the change.
- The other 24 ids ship as kit pages with an app route: `connections`, `namespaces`, `nexus-endpoints`, `clusters`, `command-journal`, `attention`, `project-status`, `executions`, `workflow-chain`, `standalone-activity`, `standalone-nexus`, `run-now`, `run-history`, `run-failure`, `run-messages`, `run-payloads`, `run-actions`, `schedules`, `task-queue`, `workers`, `deployments`, `batches`, `namespace-settings`, `domain-view`.
- `root-scenario` is a SegmentedControl id inside `root.svelte`, not a route. It does not appear in any list.
- The design audit therefore covers 25 route ids (`root` plus the 24 pages).

## Architecture

### Packages and the host contract

Three layers, each physically deletable:

- `temporal-web` and `temporal-svelte` already exist: the gateway and its resources.
- `packages/components/` (package name `@temporal-toolkit/components`) holds pages and shared components. It knows nothing about SvelteKit routing, cookies or Node.
- `applications/temporal-ui/` (package name `temporal-ui`, `private: true`) holds SvelteKit routes, the gateway mount, the connection registry, session, the shell and the launch entry. It knows nothing about page internals.

Kit build and layout follow `packages/temporal-svelte`: `svelte-package -i src`, `files: ["dist"]`, exports with `types`, `svelte` and `default` conditions, peer dependencies `svelte ~5.58.0`, `temporal-svelte`, `temporal-web` and `@lostgradient/cinder`, `sideEffects: ["**/*.css"]`. Exports use patterns (`"./pages/*"`) so no later workstream edits `package.json`.

```
packages/components/
  route-manifest.json         snapshot of prototype routes (frozen after M0)
  src/
    host/                     host contract (context, scope, links type)
    components/               components used by more than one page (M0 and per-milestone shared workstreams only)
    resources/                shared resource factories (M0 only)
    pages/<route-id>/         one folder per page; index.ts, <route-id>-page.svelte, operations.ts, components/, resources/
    generated/                gitignored: pages.ts, links.ts, route-ids.ts (from the generator)
    index.ts                  host contract plus `export * from './generated/pages.js'`
  test/
    pages/<route-id>/         unit and component tests for that page only
```

The host contract (`packages/components/src/host/`):

- `getTemporalUiHost` and `setTemporalUiHost` come from Svelte's `createContext`, storing a getter so scope changes stay reactive, mirroring `setTemporalTransport(() => transport)` in `temporal-svelte/src/context.ts`.
- `scope`: `{ connectionId: string; namespace?: string }`. Connection-level pages need only `connectionId`. A page never takes scope as a prop, so it cannot be pointed at a scope the host did not grant.
- `links`: an object of optional href builders, one per route id, typed from the generated `links.ts` (parameters come from the manifest). A page renders a link only when the builder exists and returns a string, otherwise plain text. This keeps cross-links optional and lets a host embed a single page.
- `navigate(href, { replace })`, `search` (reactive read) and `setSearch(partial)`. Pages own search parameter names, hosts own the URL.
- The transport comes from `temporal-svelte`'s `getTemporalTransport()`. A kit consumer sets two contexts.

Page props are only the route parameters the page owns, for example `{ workflowId, runId }`. For the five ids whose prototype pattern ends in a required parameter (`nexus-endpoints`, `schedules`, `workers`, `deployments`, `batches`) the prop is optional: present means detail selected, absent means the list view the prototype draws (every one of those pages draws a list with an open row).

### Route registry and generated exports

This removes shared-file edits between parallel workstreams.

- `packages/components/route-manifest.json` is written once by `tooling/snapshot-prototype-routes.ts` (reads the prototype, never writes to it) and committed. Per route id it holds `group`, `label`, `pattern` exactly as in the prototype, `listPattern` for the five required-parameter ids, `parameters`, `shipped`, `kitPage`, and the prototype `notes` (`reads`, `live`, `commands`, `states`). It is frozen after M0.
- `tooling/generate-ui-registry.ts` reads the manifest and globs `packages/components/src/pages/*/index.ts`. It writes gitignored files: `packages/components/src/generated/{pages,links,route-ids}.ts` and `applications/temporal-ui/src/lib/generated/routes.ts` (patterns, built status, parameter names). A route is built when its page folder exists.
- Every build, typecheck, dev and unit script runs the generator first as an explicit command in the script text (`node ../../tooling/generate-ui-registry.ts && ...`), so each script is self-contained and does not depend on `pre*` hooks.
- Unbuilt route ids are served by one catch-all route, `applications/temporal-ui/src/routes/[...unbuilt]/+page.svelte` with `+page.server.ts`. It matches the generated patterns (both `pattern` and `listPattern`), renders a "This page is not built yet" state with `data-route-status="unbuilt"` and `data-route-id`, and returns 404 for paths that match no registry pattern. SvelteKit prefers any specific route, so a workstream adds its route directory and the placeholder disappears with no shared edit.
- `tooling/check-ui-routes.ts` fails when a built kit page has no matching `+page.svelte` in `applications/temporal-ui/src/routes` at its `pattern` (and `listPattern`), or when a route file exists for an id the manifest does not know.

### Route patterns

Patterns come from the prototype, with `:name` becoming `[name]`:

- Required parameters stay required: `/connections/[connectionId]/nexus-endpoints/[endpointId]`, `/schedules/[scheduleId]`, `/workers/[workerInstanceKey]`, `/deployments/[deploymentName]/versions/[buildId]`, `/batches/[jobId]`.
- Each of those five also gets a sibling list route at `listPattern` (`/nexus-endpoints`, `/schedules`, `/workers`, `/deployments`, `/batches`) rendering the same kit page with the parameter absent. The list route is a deliberate addition to the prototype's patterns (the prototype page draws the list but gives it no URL). It is reported to the user.
- Required parameters remove the ambiguity the optional form had. `/deployments/versions` matches no route, and a deployment literally named `versions` is addressable at `/deployments/versions/versions/<build>`. Router tests assert both (M4-C).
- The remaining patterns are copied from `routes.ts`: `/connections`, `/connections/[connectionId]/{namespaces,clusters,command-journal}`, and under `/connections/[connectionId]/namespaces/[namespace]`: the namespace root itself, `status`, `executions`, `workflows/[workflowId]`, `workflows/[workflowId]/runs/[runId]` plus `history|failure|messages|payloads|actions`, `activities/[activityId]/runs/[runId]`, `nexus-operations/[operationId]/runs/[runId]`, `task-queues/[taskQueue]/[taskType]`, `settings`, `workflow-types/[workflowType]`.
- Identifiers may contain `/`, `%`, spaces and non-ASCII characters. Link builders apply `encodeURIComponent` per segment. A Playwright test (M0-D, using M0-B's placeholder route) round-trips such an identifier, because SvelteKit's `%2F` handling must be verified and not assumed. If it fails, the failure is reported before M1 begins, not worked around silently.

### Gateway host for several connections under local trust

The gateway mount is `applications/temporal-ui/src/routes/temporal/[connectionId]/+server.ts`. Putting the connection in the URL path selects the executor with no body inspection, which removes the request-body peek the earlier proposal needed.

- `applications/temporal-ui/src/lib/server/connections.ts` holds a registry `Map<connectionId, { operator, connection, settings }>` built lazily from profiles via `resolveOperatorConnection` (`packages/temporal-web/src/operator-configuration.ts`). Profiles come from `TEMPORAL_UI_PROFILES_FILE` or the default profiles location the CLI uses.
- `withConfiguredTemporalOperator` is callback-scoped and closes the connection on return, so it cannot be a long-lived host. `operator-factory.ts` replicates its body (`Connection.lazy`, `Client`, data converter via `configuredOperatorCodec`, `createTemporalOperator`, per-call bearer token read, `connection.withApiKey`) and keeps it open. A grep guard forbids importing `withConfiguredTemporalOperator` under `applications/temporal-ui/src/lib/server`.
- `authenticate(request)` returns a `RequestContext` whose scope is `{ connectionId: <path parameter>, authorizationKey: <session cookie> }`. The cookie is an `httpOnly`, `sameSite=strict` random value issued by `session.ts` and rotated on sign-out.
- `applications/temporal-ui/src/lib/server/authorization.ts` exports `localTrustAuthorization`, the only place the policy lives and the replaceable gateway authorization hook. It allows any namespace on a configured connection, allows connection-level resources only on the request's own `connectionId`, and allows resource kind `cluster` only when the profile permits it. This differs on purpose from `withConfiguredTemporalOperator`, which allows exactly one namespace, because the UI lists and switches namespaces.
- M0-C first reads `packages/temporal-web/src/server/handler.ts`, `references.ts` and the executor to confirm how the envelope's claimed context is checked against the `RequestContext`, and records the result in a code comment and a test.
- Optional operation groups are installed by supplying their options. Defaults for the local app, a decision made here and reported: `receiptStore`, `viewsDirectory` and artifacts live under `$TEMPORAL_UI_DATA_DIRECTORY` (default: the operating system's per-user data directory plus `temporal-ui`), in one subdirectory per connection id; `payloads` uses the profile's configured codec endpoint through a server-side resolver; `doctor`, `workflowStreams`, `host`, `workerFleet` and `applicationManifest` are configured from the profile. A page for an uninstalled group renders `CapabilityReason` with kind `not-installed` or `host-configuration`, and never hides.
- Commands rely on the handler's Origin rule. The app passes `event.url.origin`. The launcher and any proxy must preserve the public origin, and a test posts a command without an Origin header and expects `FORBIDDEN`.

### Shell, connection switcher and namespace switcher

- `applications/temporal-ui/src/routes/+layout.server.ts` loads the profile list (no gRPC call, connections are lazy). The shell renders the connection switcher from it and a namespace switcher from a client-side `namespace.list` read through the gateway.
- Both switchers drive the URL. Switching connection goes to `/connections/<id>/namespaces`. Switching namespace keeps the current route id when it has no namespace-specific parameters (executions, settings, schedules list, and so on) and otherwise goes to that namespace's attention page. Both are persisted by an `httpOnly` cookie `temporal-ui-last-namespace.<connectionId>` read by the root redirect.
- Navigation renders the six prototype groups other than Design (Connection, Namespace, Executions, Workflow run, Platform, Namespace administration) as Cinder `SideNavigation` at 1280 px and a `Collapsible` labelled `All pages` at 390 px. Workflow run entries appear only when a run is in scope.

### Data access per page

All finite reads use `createReadResource` from `temporal-svelte` through factories that fix `scopeKey` as `[connectionId, authorizationKey, namespace]`, so a scope change drops results. Commands use `createCommandTracker` with `invalidate` wired to each descriptor's `invalidates`. Resources `temporal-svelte` lacks (plan review, reset plan, long-poll observations, `workflow.explain`, `connection.status`, list resources, receipts, saved views) are written kit-local and promoted later; this is recorded as a risk, not a milestone.

Always read `error.detail.outcome` and `retry`. `UNKNOWN_OUTCOME` routes to `receipt.reconcile` and a link to the command journal and never offers a retry. `createCommandTracker.run` does not drive `receipt.reconcile` itself, so the kit adds that policy once (M0-F).

| Route id | Reads | Live | Commands built |
| --- | --- | --- | --- |
| connections | `connection.doctor`, `connection.capabilities`, `namespace.list`, `server.health`, `server.system-info`, `server.cluster-info` | none | none |
| namespaces | `namespace.list`, `namespace.describe` | none | `namespace.delete` via plan |
| nexus-endpoints | `nexus-endpoint.list`, `nexus-endpoint.describe` | none | `nexus-endpoint.delete` via plan |
| clusters | `cluster.list` | none | `cluster.remove` via plan |
| command-journal | `receipt.list`, `receipt.get`, `receipt.inspect-write` | none | `receipt.reconcile` |
| attention | `workflow.count`, `task-queue.section`, `deployment.list`, `schedule.list`, `batch.list`, `worker.list`, `view.*` | none | none |
| project-status | `connection.status` | none | none |
| executions | `createWorkflowSearchResource`, `workflow.count`, `namespace.search-attributes`, `application.describe`, `view.list`, `view.run`, `standalone-activity.count`, `standalone-nexus.count` | none | `workflow.start`, `view.save`, `view.delete`, `view.export`, `view.import` |
| workflow-chain | `workflow.trace`, `workflow.describe`, `workflow.search`, `workflow.result` | none | none |
| run-now | `createWorkflowExecutionResource`, `workflow.explain`, `workflow.result`, `workflow.stack-trace`, `attached-nexus.describe` | `createHistoryResource` | none |
| run-history | `history.page`, `history.reverse-page` | `history.follow` | none |
| run-failure | `workflow.result`, `history.page`, `workflow.describe` | none | none |
| run-messages | `application.describe`, `workflow.metadata`, `workflow.query`, `task-queue.section` | `workflow.poll-update`, `workflow-stream.poll` | `workflow.signal`, `workflow.update` |
| run-payloads | `workflow.describe`, `payload.decode` | none | none |
| run-actions | `workflow.reset-points`, `workflow.reset-plan`, `plan.*`, `history.export`, `history.export-diagnostic` | none | `workflow.request-cancellation`, `workflow.terminate`, `workflow.reset` (via `workflow.apply-reset-plan`), `workflow.pause`, `workflow.resume`, `workflow.change-version`, `workflow.delete` |
| standalone-activity, standalone-nexus | `standalone-*.describe` | `standalone-*.result` | cancel, terminate and delete via plan (activity also reset) |
| schedules | `schedule.list`, `schedule.count`, `schedule.describe`, `schedule.matching-times` | none | `schedule.patch` (trigger, pause, resume, backfill), `schedule.delete` via plan |
| task-queue | `task-queue.section`, `task-queue.diagnose`, `task-queue.telemetry`, `task-queue.partitions` | none | `worker-fleet.prepare`, `worker-fleet.apply` |
| workers | `worker.list`, `worker.count`, `worker.describe` | none | none |
| deployments | `deployment.list`, `deployment.describe`, `deployment.describe-version` | none | `deployment.set-ramping`, `deployment.delete-version`, `deployment.delete` via plan |
| batches | `batch.list`, `batch.describe`, `receipt.*` | none | `batch.start`, `batch.stop` via plan |
| namespace-settings | `namespace.describe`, `namespace.search-attributes`, `workflow-rule.*` | none | `namespace.update`, `namespace.remove-search-attributes`, `workflow-rule.delete` |
| domain-view | `workflow.search`, `workflow.query` | `workflow-stream.poll` | the signal or update the registered contract names |

The table is the result of applying one scope rule to every command in the route notes. A command is built when a labelled control for it appears in the prototype page code and every input the operation needs is drawn or comes from the page's own context (an identity, never a typed value). Whether the prototype wired a handler to the button is irrelevant, because the kit supplies the operation and the shared outcome states (plan review, reconcile, capability reasons). Under this rule `Trigger now`, `Pause`, `Resume` (`schedules.svelte:70-71`), `Pause this run` (`run-actions.svelte:378`), both Export buttons (`run-actions.svelte:384,389`) and `Set ramp` (`deployments.svelte:56`, a drawn Slider) are built even though they are bare buttons in the prototype, and retention and archival (`namespace.update`) are built because their Select and Toggle are drawn. `Register namespace`, `New endpoint`, `Connect cluster` and `New schedule` are excluded because the inputs the operation needs (a namespace specification, an endpoint target, a cluster address, a schedule specification) are not drawn anywhere. `packages/components/drawn-commands.json` records `control`, `inputs` and prototype evidence per command, and `tooling/check-ui-scope.ts` fails when `drawn` disagrees with the rule, when the built set differs from the table, or when the `drawn: false` set differs from `packages/components/excluded-commands.json`.

Every operation id in the table, and every other id this plan names (about 90), was grepped against `packages/temporal-web/src` and `packages/temporal-cli/src` and found, including `task-queue.diagnose`, `deployment.delete-version`, `deployment.delete`, `batch.stop`, `view.export` and `view.import`. In particular `server.system-info`, `server.cluster-info`, `server.health` and `server.index-search-attributes` are defined by `serverRead` in `packages/temporal-web/src/operations/administration.ts`. The earlier "server.* does not exist" gap is deleted. The id the prototype notes call `workflow.cancel` is `workflow.request-cancellation` in `packages/temporal-web/src/workflow.ts`; pages use that id.

### Plan-only and direct dispatch

Every command page supports both paths. `connection.capabilities` returns `dispatch: 'direct' | 'review-plan-required'` per exact input, and `CapabilityReason` reads it. `PlanReview` drives `plan.prepare`, `plan.show` and `plan.apply` with `confirm: digest`, and for resets `workflow.reset-plan` then `workflow.apply-reset-plan`. The prototype's `hostPolicy` module state and example Toggle are deleted.

### Cinder link, dedupe and generated files

- One place names the dependency: the `pnpm-workspace.yaml` catalog entry `'@lostgradient/cinder': link:/Users/stevekinney/Developer/corvidae/components/cinder`, with both new packages declaring `"@lostgradient/cinder": "catalog:"`. The path is absolute because this worktree lives under `~/.agent-worktrees/claude`, where a relative link to the sibling `corvidae` checkout would point at the wrong place. M0-B tests that pnpm 12.21.0 accepts `link:` in a catalog. If it does not, the fallback is the same absolute spec in each package's `package.json` plus a workspace `overrides` entry, and the swap in M5 touches those places. Do not use `file:` or `workspace:`.
- `link:` installs nothing from Cinder's own `package.json`, so its `catalog:` and `workspace:*` dependencies never reach pnpm. Cinder's own dependencies resolve through its real path into corvidae's Bun tree.
- Duplicate Svelte runtime. Cinder resolves `svelte` from its own tree: `~/Developer/corvidae/components/cinder/node_modules/svelte` is 5.57.1 while the toolkit catalog pins 5.58.0. Through a `link:`, Vite follows the symlink to the real path, so Cinder's `.svelte` files can import a second runtime that breaks context and effect scheduling. The earlier spike measured only Vite's optimizer output on Node 26 and did not run a negative control, and `vite-plugin-svelte` already dedupes Svelte by default, so the explicit settings below are a belt-and-braces guard against bypassing resolvers and the check is written to prove the outcome rather than the settings:
  - `applications/temporal-ui/vite.config.ts` sets `resolve: { dedupe: ['svelte'] }`, aliases `svelte` and `svelte/*` to the app's copy (regular expression alias on `^svelte(/.*)?$` resolved from the app's own `node_modules`), and sets `ssr: { noExternal: ['@lostgradient/cinder', '@lostgradient/markdown', '@temporal-toolkit/components'] }`.
  - The kit's own Vitest browser configuration repeats the dedupe and alias.
  - Proof is mechanical: `tooling/check-single-svelte.ts` (M0-B) builds the app to a scratch directory with `build.sourcemap: true`, reads every `.map` file, takes each `sources` entry that contains `/node_modules/svelte/`, resolves it against the map's directory and `realpath`s it, walks up to the package root and reads that `package.json` version, and asserts the set of distinct versions is exactly `{5.58.0}`. Reading the version from the package root works for pnpm and Bun layouts alike (`.pnpm/svelte@x` and `.bun/svelte@x`). It also runs a Vite `pluginContainer.resolveId('svelte/internal/client', importer)` probe for three importers (an app file, a kit file, and Cinder's real-path `src/components/button/button.svelte`) and asserts one identical resolved path. A browser test (below) proves a Cinder component that uses context renders inside a kit page.
  - The 5.57.1 versus 5.58.0 skew is recorded as a Cinder gap.
- CSS layers. Cinder declares `@layer cinder.tokens, cinder.foundation, cinder.components, cinder.utilities`. Any unlayered app CSS beats every Cinder layer. The app's `src/app.css` declares `@layer cinder.tokens, cinder.foundation, cinder.components, cinder.utilities, app.overrides;` and all override rules live inside `@layer app.overrides`. A Chromium test asserts an override rule wins over the Cinder rule it targets in the built output and in dev.
- The root barrel import `import '@lostgradient/cinder'` is made once in the root layout. M0-B reads whether the root barrel loads the utilities layer. A Chromium test asserts a Cinder utility class (chosen from `utilities.css` by the workstream) computes its documented style. If it does not, the layout also imports `@lostgradient/cinder/utilities.css`.
- Generated, gitignored Cinder files (`src/styles/tokens-base.css`, `token-utilities.css`, the token registry, `.metadata/`, `.types/`) must exist before Vite starts and `.types` was stale on disk during research. `tooling/ensure-cinder-generated.ts` runs `bun run metadata` and `bun run types` inside the Cinder directory when an output is missing or older than `src/index.ts`, and fails with an actionable message when Bun or the directory is absent. Needing Bun for this step is a deliberate exception to the Node and pnpm toolchain in `tooling/toolchain.json`, limited to the local-source phase and removed by the M5 pin. Package scripts (`typecheck`, `build`, `dev`, `test:unit` of both packages) run it with `--check` only, which fails with instructions and never writes into the Cinder checkout. The root `cinder:prepare` script is the single place that generates, and the root `build` and `test:unit` run it first.
- CI policy, a decision and not an open question: until M5-D the branch carries a machine-local `link:` and is not pushed to a ref that runs `.github/workflows/verify.yml`, so hosted CI never sees an uninstallable lockfile. `verify` and `typecheck` need Bun and the corvidae checkout at `/Users/stevekinney/Developer/corvidae` until M5-D, so they cannot run on hosted CI or another machine before then. M0-H adds the new checks to `verify` only after every script it names exists. M5-D is the gate for hosted CI, and it replaces the link with a published version. `verify` already includes every new check, so the existing workflow step needs no edit beyond what M5-C finds missing when it runs `pnpm verify`. Local gates run on this machine with the corvidae checkout present.
- Cold SSR through the root barrel took about 56 s and a build about 25 s in the spike. Accepted for the local-source phase.
- `guardThemeTransitions()` and `trackInputModality()` are called once from `applications/temporal-ui/src/lib/guards.ts` in the root layout's `onMount`.
- The four remaining prototype `:global` overrides (icon-only `.cinder-copy-button`, `.cinder-payload-inspector__title`, `.cinder-description-list__row[data-cinder-linked] dd`, and `.cinder-spotlight__value` taking the heading colour) live in `applications/temporal-ui/src/lib/shell/cinder-overrides.css` inside `@layer app.overrides`. `tooling/check-cinder-overrides.ts` compares the rule count to `applications/temporal-ui/src/lib/shell/cinder-overrides.budget.json` (value 6: the four prototype overrides, the payload summary rule and the shared coarse-pointer rule; the fifth prototype override, the stacked table row inset, was retired when Cinder shipped COR-2760) and fails when it is exceeded. The same file holds ceilings for listed bridges (85, down from 112 after COR-2770, COR-2760, COR-2769, COR-2768 and COR-2765 and the consumer fixes) and for `:global` reach-ins (26, down from 29).
- Cinder may be changed only when a milestone cannot proceed without it. Every change is recorded in `documentation/temporal-ui/cinder-changes.md` (path, reason, milestone) and reported separately.
- Publish-time swap (M5-D): change the single catalog entry to the exact published version, delete `ensure-cinder-generated.ts` and the Bun requirement, drop the `@lostgradient/markdown` `noExternal` entry only if a test shows the published markdown loads on Node 22.23.2, and keep the dedupe and alias.

### Testing strategy

Runner decision. The repository's `test:unit` scripts are `tsx --test 'test/*.unit.test.ts'`, and tsx cannot compile `.svelte` files or runes. Vitest is added to the catalog and used by `packages/components/` and `applications/temporal-ui/`:

- `vitest`, `@vitest/browser-playwright` and `vitest-browser-svelte` are added to `pnpm-workspace.yaml` (M0-E), at the newest releases that are at least two weeks old, confirmed with `pnpm view <name> time --json` and `pnpm view vitest-browser-svelte peerDependencies`. M0-E records the chosen versions in the commit message and fails if `vitest-browser-svelte` does not accept Svelte 5.58.0.
- Two Vitest projects per package: `logic` (Node, files `test/**/*.unit.test.ts`, with the Svelte plugin so `.svelte.ts` rune files work) and `component` (real Chromium through the Playwright provider, files `test/**/*.component.test.ts`). Both are run by `test:unit` as `vitest run`, so the root `pnpm test:unit` picks them up. Component tests run in real Chromium, never a DOM shim.
- Pure logic that the other packages test with tsx stays in `*.unit.test.ts` and runs under the `logic` project.

Layers:

- Unit and component: status-word tone maps, link builders and encoding, query-to-criteria, run derivations, capability kind precedence, plan state machine, `CapabilityReason` rendering, link-or-text rendering.
- Navigation in browser tests. Every spec navigates with `visit(page, path)` and `reload(page)` from `applications/temporal-ui/tests/support/navigation.ts`, which wait for the root layout to set `data-temporal-ui-hydrated` on the document. A control used before hydration has no handler, so a direct `page.goto` made the connection switcher spec fail in 4 of 8 repeated runs. `tooling/check-ui-test-navigation.ts`, part of `pnpm check:ui`, fails on any direct `page.goto` or `page.reload` under `applications/temporal-ui/tests`.
- Stubbed gateway (`temporal-ui-stubbed` Playwright project): every designed state is a test that intercepts `POST /temporal/<connectionId>` with `page.route` and returns typed envelopes. `applications/temporal-ui/tests/support/gateway-stub.ts` validates each stubbed response against the operation's output schema and throws when a stub drifts.
- Live (`temporal-ui-live` project): the real local Temporal server using the repository's tooling. A setup project starts the server the way `tooling/temporal-server.ts` does (embedded server built from `cli/`, namespaces `default` and `toolkit-development`, a dedicated port) and seeds it through `@temporal-toolkit/temporal-fixture` (`pnpm fixtures:seed`). Specs reuse the seeded workflows, schedules and queues and extend the seed only through that package. If the server cannot start, the setup project fails with a message naming the prerequisite (Go toolchain, native server build, free port). The live project is never silently skipped.
- Visual (`temporal-ui-visual` project): real Chromium at 390x844 and 1280x800, each in light and dark (`colorScheme`), four combinations per route. `applications/temporal-ui/tests/support/layout-assertions.ts` exposes `assertNoOverlap(page)`: no horizontal page scroll (`scrollWidth <= clientWidth`), no intersecting sibling interactive rectangles larger than 1 px, no text clipped by an ancestor without a `title` or accessible expansion, and every `canvas` or `svg` chart has non-zero size and a text alternative. `defineVisualChecks({ routeId, path, fixture })` generates the four tests, so each route's visual spec is a few lines and layout feedback applies to every similar page. Screenshots are saved under `test-results/` for review.
- Configuration. The existing `tooling/playwright.config.ts` is left untouched. `tooling/playwright.temporal-ui.config.ts` (M0-D) defines the projects with glob `testMatch` (`applications/temporal-ui/tests/stubbed/**/*.spec.ts`, `applications/temporal-ui/tests/live/**/*.spec.ts`, `applications/temporal-ui/tests/visual/**/*.spec.ts`), so later milestones add specs without editing configuration. Its web servers preview the built app on port 4175 (stub profile) and 4176 (live profile `tooling/temporal-ui-live-profile.json`), with `reuseExistingServer: false`. Playwright stops `webServer` entries only after every project and teardown finishes, so port release is asserted by `tooling/check-ui-ports-released.ts` after the run. Stubbed and visual tests keep the 20 s test timeout of the existing configuration. The live project's test timeout is 60 s because a live test starts a workflow and polls Visibility and history; individual waits stay bounded by `expect.poll` with explicit intervals and a 15 s ceiling, and the server cold start lives in the setup project, not in tests. This is a new project with its own design, not a raised limit on an existing one. The root `test:browser` (edited by M0-H) runs both configurations in sequence and then the port check.
- Design state coverage. `packages/components/route-manifest.json` carries every prototype `notes.states` string and every page-coded state (`codedStates`, see M0-A), which the audit enforces equally. A design row is `<route-id>#<slug>` for each state, plus one `<route-id>#layout` row per route. `applications/temporal-ui/tests/design-audit/<route-id>.json` maps each row to a test title, `tooling/check-design-audit.ts --routes <ids>` fails on any unmapped row and on any mapped title that does not exist verbatim in a spec file, and each milestone's verification runs it for that milestone's routes. Test titles are prefixed `[<route-id>]`. A state replaced by a documented departure maps to its `packages/components/accepted-departures.json` id instead of a test.
- Operation id guard. `tooling/check-ui-operation-ids.ts` extracts every string literal under `packages/components/src` and `applications/temporal-ui/src` whose first dotted segment is a first segment of a catalog id and requires it to be in the union of two sources it loads itself: the ids of `operatorCatalog()` from `packages/temporal-cli/dist/operator-catalog.js` (the source the reference generator uses) and `applicationManifestOperation.descriptor.id` from `packages/temporal-web/dist/index.js`. It therefore does not depend on M0-G finishing. It also fails when source references an operation the scope file marks `excluded`. It runs from M0 so a mistaken id is caught when written.
- Residue guard. `tooling/check-ui-residue.ts` scans `.ts` and `.svelte` files in `packages/components/src` and `applications/temporal-ui/src` (tests excluded) and fails on these exact regular expressions. Each has a positive and a negative case in `tooling/check-ui-residue.test.ts`, and the bare words are matched only in URL-parameter position so prose such as "form sources" never matches:
  - `\bsample[A-Z]\w*`, `data\.json`, `route-notes`, `\bdeepLink\(`, `\bUncapturedRun\b`, `\bchainWorkflowId\b`, `\brunChoices\b`, `\bresetRunId\b`, `\blocation\.hash\b`, `\bhostPolicy\b`, and `(["'`])design-notes\1`.
  - `\blabel=(["'])(?:Example|Scenario)\b[^"']*\1` (an Example or Scenario control label), and `\bExample\.(?=["'`])`(a description string ending in`Example.`).
  - Sample-only URL parameters, in four anchored forms, for the names `scenario|outcome|policy|source|receipts|bundle|pollers`: `(?:searchParams\.get|search\.get|readSearch)\(\s*(["'])(?:NAMES)\1`, `setSearch\(\s*\{[^}]*\b(?:NAMES)\s*:`, `[?&](?:NAMES)=`, and `\.parameters\.(?:NAMES)\b`. It does not ban `default` or `local`, which are legitimate namespace and profile names, and it does not ban `localStorage` wholesale.
- Design review gate. The `design-review` skill in this environment is scoped to Interborough and a Claude Design canvas through its own `design-reviewer` agent. Nothing establishes that it accepts a read-only prototype directory or produces per-row verdicts, so it is not the gate and is not relied on. The gate is mechanical plus a recorded review. Mechanical: `tooling/check-design-audit.ts` (every design row mapped to an existing test, see above) and the visual project (four screenshots per route under `test-results/`). Recorded: at the end of each milestone the coordinator compares those screenshots with the published design (`https://claude.ai/artifact/T7vfvxjPuQdETSSM8XP3VT`) and the prototype page, and writes `documentation/temporal-ui/evidence/m<n>/design-review.md` with one line per design row of the milestone's routes: `<row id> | match | departure | not-applicable | <note>`. `tooling/check-design-review.ts --routes <ids>` fails when a row of those routes has no verdict, when a row id is unknown, or when a `departure` row id is not in `packages/components/accepted-departures.json`. Any other deviation is fixed in the milestone that introduced it. The review step itself is a human or coordinator judgment, and the checker only proves it was completed and recorded.

### Design principles as criteria

The prototype's Design page principles become checks each milestone's tests assert where they apply: every fact shows a source and age; a command is a claim until observed (state copy never says "done" for an unconfirmed command, and the unconfirmed-start copy contains the sentence `does not prove that this request caused it` from the prototype's command-journal and reconcile states); destructive actions are reviewed; observation is not proof of cause; identity is exact; every feature is visible with a reason (a held-back control renders `CapabilityReason`, never disappears); payloads stay encoded until decoded on purpose.

### Launching from the CLI

Two launch paths share one launcher module, `packages/temporal-cli/src/ui-launcher.ts`, which starts the built adapter-node server (`node <entry>`) with `PORT`, `HOST=127.0.0.1`, `ORIGIN`, `TEMPORAL_UI_PROFILES_FILE` and `TEMPORAL_UI_DATA_DIRECTORY`, waits for readiness through `/healthz` (the TypeScript counterpart of the Go poll in `cli/server-ui.go`: 100 ms interval, 20 s ceiling, exit on early child exit), and stops the child when the CLI exits.

- Path one, `--ui` on the existing host start path: `runOperatorHost` in `packages/temporal-cli/src/operator-host.ts` keeps `prepareTemporalServer` exactly as it is, so `settings.uiPort` (explicit, or derived as `port + 1000`) stays non-zero through preparation. That is what makes the accompanying codec's `allowedOrigins` equal `http://127.0.0.1:<uiPort>` (`server-configuration.ts` computes it only for a non-zero `uiPort` and starts the codec before the child), keeps `--ui-oidc-config` and `--ui-codec-endpoint` valid (both throw on a zero port), and wires `uiCodecEndpoint` to the codec. Only afterwards does `runOperatorHost` clone the prepared configuration for the child with `uiPort: 0`, `uiOIDCConfig: undefined` and `uiCodecEndpoint: undefined`, so the Go `startLocalUI` is skipped and the Go child never sees any UI setting (the child reads its configuration as JSON on stdin; its field names are `uiPort`, `uiOIDCConfig` and `uiCodecEndpoint`, and the user-facing flag is `--ui-oidc-config`, settings key `uiOidcConfig`). The launcher takes the real port, OIDC file and codec endpoint from the unmodified prepared configuration. After the child's ready line it starts the new app, generates a profile pointing at the child's gRPC address and namespaces, and rewrites the ready line with `uiUrl`. The existing rewrite runs only when `codecUrl` or `launchMcp` is set and otherwise pipes stdout straight through, so its condition becomes `codecUrl || launchMcp || launchUi`. No edit to `server-configuration.ts` is needed.
- Path two, `temporal ui`: a new command dispatched from `packages/temporal-cli/src/operator-cli.ts` that accepts the existing connection flags (`--profile`, `--profiles-file`, `--address`, `--tls*`, `--namespace`, `--bearer-token-file`, `--oidc-session-file`, `--codec-endpoint` and the rest of `connectionFlags`) plus `--ui-port` (default 8233, never 0) and `--ui-oidc-config` (the same existing flag and settings key as `--ui`; there is no native child, so the launcher uses it directly), builds the same profile, starts the same app, prints a ready line with `uiUrl`, and runs until interrupted. It points at any reachable server.
- OIDC callback handling (replacing `webUIAuthentication` in `cli/server-ui.go`). The accepted file is the one the Go code accepts: a regular file of at most 64 KiB containing one provider as JSON or YAML (`providerUrl`, `clientId`, `clientSecret`, optional `issuerUrl`, optional `callbackUrl`, `scopes`, the field names `fixtures/temporal/oidc-authentication.ts` writes), the provider and issuer URLs must be `https` (or loopback `http` only when the provider URL is `http`), no credentials or fragments in them, `openid` is always prepended to scopes, and the callback must equal `http://127.0.0.1:<port>/auth/sso/callback`. The app implements `/auth/sso` (authorization-code flow with PKCE and `state`, using `openid-client`, already in the catalog) and `/auth/sso/callback` (state and nonce verification, token exchange, session establishment). When an OIDC file is supplied, the gateway's `authenticate` requires an established session and passes the access token as the call bearer; without one, local trust applies.
- `/healthz` returns 503 until the registry can answer `server.health` for the launch profile, then 200.
- The app must be distributable with the CLI: the CLI's `prepack` script copies `applications/temporal-ui/build` into `packages/temporal-cli/ui/` (the `pack:local` script already builds first), and the launcher resolves the entry from `TEMPORAL_UI_ENTRY`, then the packaged copy, then the repository build. This packaging choice is an assumption and is reported.

### Tooling notes

- Node. This repository pins 22.23.2 (`engines.node`, `tooling/toolchain.json`). The shell default on this machine is v26.6.0, and the earlier Cinder spikes ran on 26. Executors run every command under 22.23.2 with `mise exec node@22.23.2 -- <command>` (mise has 22.23.2 installed) and `/opt/homebrew/bin/pnpm` (12.21.0) first on `PATH`, because the `~/Library/pnpm` shim fails to switch to 12.21.0. Each milestone's first verification step prints `node --version` and expects `v22.23.2`. This planning session used v26.6.0 only to read files and ran no build.
- Conventions: oxlint, prettier (`singleQuote`, `proseWrap: never`, `prettier-plugin-svelte`), kebab-case file names, `.ts` and `.svelte` only, full-word identifiers, `catalog:` for every dependency, `#lib/*` import map in the app, `svelte-kit sync && svelte-check` as the app `typecheck`. Lint is extended to `oxlint packages fixtures tooling applications/temporal-ui`. `applications/playground` stays outside lint deliberately: it is a separate, existing application and this plan does not change its status.
- The root `tsc --noEmit` covers `tooling/**/*.ts` (new tooling scripts are therefore type-checked). App and kit tests are covered by each package's own `typecheck`.
- No commit carries AI attribution.

### Ownership rules for parallel workstreams

- Within a milestone, workstreams own disjoint paths. Page code lives only in `packages/components/src/pages/<route-id>/**` and `packages/components/test/pages/<route-id>/**`, app routes only in the route's own directory, and tests only in `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/<route-id>/**`. A route-specific fixture lives in `applications/temporal-ui/tests/fixtures/<route-id>/`.
- Shared files have one owner and are frozen after M0: `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.gitignore`, `packages/components/package.json` and `applications/temporal-ui/package.json` (M0-E), root `package.json` scripts (M0-H, after E), `packages/components/route-manifest.json`, `packages/components/drawn-commands.json`, `packages/components/excluded-commands.json`, `packages/components/src/host/**`, `packages/components/src/index.ts`, `packages/components/src/components/*.svelte` and `packages/components/src/resources/**` (M0), `fixtures/temporal/ui-scratch.ts` (M0-D), `applications/temporal-ui/src/routes/+layout*`, `applications/temporal-ui/src/lib/shell/**`, `applications/temporal-ui/src/lib/server/**` (M0-C, except where M5-A names the `authenticate` and bearer-path edits), `applications/temporal-ui/tests/support/**`, `tooling/**` created in M0. A later workstream that finds it needs a change in a frozen file stops and reports it to the coordinator, who assigns it as a named change to its M0 owner. M3-A owns `packages/components/src/components/run/**`, M5-B, M5-A and M5-D own the specific frozen files they name. M2-A owns `packages/components/src/lib/batch-selection.ts`, which M4-A imports without editing.
- No new third-party dependency after M0 without coordinator approval, which is a named change to M0-E's files. The lockfile changes in M0-E and M5-D only (`openid-client` is declared in `applications/temporal-ui/package.json` by M0-E).
- Scratch data for live specs (a namespace, schedule, workflow or worker control) comes from `fixtures/temporal/ui-scratch.ts`, owned by M0-D. A missing helper is a named change to M0-D, not an edit by the page workstream.
- Every milestone's verification list below is run under Node 22.23.2 and must exit 0. `pnpm test:browser` builds first, then runs both Playwright configurations. The live setup project seeds the server it starts, so no verification step seeds separately.
- Where two workstreams in one milestone need the same component, it lives in that milestone's workstream A and the others start after A merges. This is stated per milestone.

## M0: Foundation

Routes built: none. The placeholder catch-all serves every route id. Purpose: the toolchain, host contract, registry, shell, gateway host, harness and shared primitives that every later milestone only consumes.

Order, written so that no acceptance criterion needs a file that a later workstream creates:

- E first. It owns manifests, catalog, lockfile and ignore rules only. It does not run `build`, `typecheck`, `lint` or `pack:local`, because no package has sources yet. The root `build` is expected to be red between E and B and nobody runs it in that window; every workstream runs only its own filtered commands.
- A and G start after E. G is independent and may run at any point after E.
- B starts after A merges (the app imports the kit host contract and the generated registry). F starts after A merges and runs in parallel with B.
- C starts after B merges (it needs the app scaffold).
- D starts after B and C merge. The harness previews the built app (port 4175) and the built app with the gateway mount (port 4176), so both must exist.
- H is last, after A to G merge. It owns every gate that needs the whole tree (root `lint`, `verify`, `pack:local`, `test:browser`, the `check-ui-*` scripts) and the Playwright specs for B, C and F, which cannot run before the harness (D) exists.

Directory naming, because the names are easy to confuse: `applications/temporal-ui/test/` and `packages/components/test/` hold Vitest tests (`*.unit.test.ts` under the `logic` project, `*.component.test.ts` under the `component` project). `applications/temporal-ui/tests/` holds Playwright specs and their support code. A component test that needs a component with no page yet uses a fixture component under `packages/components/test/<area>/fixtures/`, never under `packages/components/src`.

### M0-E: Workspace and manifests

Files: root `package.json` (script edits limited to `test:unit` staying as is and no gate edits, which belong to H), `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.gitignore` (adds `packages/components/src/generated/`, `applications/temporal-ui/src/lib/generated/` and `packages/temporal-cli/ui/`), `packages/components/package.json`, `applications/temporal-ui/package.json`.

Acceptance:

- `pnpm-workspace.yaml` contains catalog entries for `vitest`, `@vitest/browser-playwright`, `vitest-browser-svelte` and for the `@lostgradient/cinder` link, and no version outside the catalog.
- `packages/components/package.json` and `applications/temporal-ui/package.json` declare every script and dependency this plan needs (build, typecheck, `test:unit`, dev, preview), including `openid-client` in `applications/temporal-ui/package.json` (so M5-A edits no manifest and no lockfile), and use `catalog:` for every dependency. Later workstreams never edit them.
- `pnpm install` exits 0, the lockfile is regenerated once, and `pnpm install --frozen-lockfile` then exits 0.
- `git check-ignore packages/components/src/generated/x applications/temporal-ui/src/lib/generated/x packages/temporal-cli/ui/x` exits 0.
- E's commit message records the chosen Vitest versions (see Testing strategy) and E fails if `vitest-browser-svelte` does not accept Svelte 5.58.0.
- E does not claim `pnpm lint`, `pnpm run build` or `pnpm pack:local` exit 0. Those are H's.

### M0-A: Kit scaffold, host contract, registry and unit runner

Files: `packages/components/tsconfig.json`, `packages/components/vitest.config.ts` (including the Svelte dedupe and alias), `packages/components/src/host/**`, `packages/components/src/index.ts`, `packages/components/route-manifest.json`, `packages/components/drawn-commands.json`, `packages/components/excluded-commands.json`, `packages/components/accepted-departures.json`, `packages/components/test/host/**` (including `packages/components/test/host/fixtures/link-or-text.svelte`), `tooling/prototype-coded-states.json`, `tooling/snapshot-prototype-routes.ts`, `tooling/generate-ui-registry.ts`.

Acceptance:

- `pnpm --filter @temporal-toolkit/components run build` exits 0, and `packages/components/dist/index.js` and `packages/components/dist/index.d.ts` exist.
- `packages/components/route-manifest.json` contains 26 ids, exactly one with `shipped: false` (`design`), exactly one with `kitPage: false` and `shipped: true` (`root`), and a `listPattern` on exactly the five required-parameter ids. `root-scenario` appears nowhere in the manifest. Per route it holds `states` (every prototype `notes.states` string, machine-read) and `codedStates` (see below).
- `codedStates` exist because the prototype codes states in page files that `notes.states` does not list. Each entry is `{ id, text, evidence: { file, needle } }`, curated in `tooling/prototype-coded-states.json` and copied into the manifest. It is seeded with: `connections` (`advertises-schedules`, `does-not-advertise-schedules`, `recent-namespaces`), `executions` (`no-results`, `pinned-to-deployment-version`, `scheduled-runs`, `unfiltered-attributes-caption`, plus the server-rejected query), `run-now` (`versioning-rail`, `frontier-now-marker`, `task-queue-backlog-unreported`), `run-actions` (`version-move-may-not-replay`, `reset-consequences`), and `attention` (`views-not-configured`, `enrichment`, `visibility-lag`). Every `<Callout`, `<EmptyState` and `<Spotlight` in a route's prototype page must be cited by some `states` or `codedStates` evidence needle, or be listed in `uncitedAllowed` with a reason; `snapshot-prototype-routes.ts --check` fails otherwise. This makes completeness mechanical instead of a reading exercise.
- `node tooling/snapshot-prototype-routes.ts --check` exits 0. It re-reads the prototype and compares ids, groups, patterns, `states` and every `codedStates` evidence needle to the committed manifest. The prototype is a machine-local `tmp` directory: if it moves, the check fails with a message naming the missing directory, the M0 gate and M5-C fail with it, and the committed manifest then stands as the record until the coordinator names a replacement path. The check is not in `verify`.
- `packages/components/drawn-commands.json` has an entry for every command in the manifest's notes, with `control` (the label of the control, or null), `inputs` (`none-required`, `drawn` or `missing`), `evidence` (prototype file and line) and `drawn` (boolean). The scope rule is: a command is built when a labelled control for it appears in the prototype page code and every input the operation needs is either drawn or taken from the page's own context (an identity, never a user-typed value). Whether the prototype wires a handler to the button does not matter, because the kit supplies the operation and the shared outcome states. A labelled control whose required inputs are not drawn is excluded. A `packages/components/test/host` unit test asserts that `drawn` equals (`control` is non-null and `inputs` is not `missing`), that every manifest command is classified, and that the `drawn: false` set equals `packages/components/excluded-commands.json`. H's `check-ui-scope.ts` runs the same rule from the command line.
- `packages/components/accepted-departures.json` lists the deliberate differences from the prototype and is the only source the design-review checker accepts as a departure. It names: the `design` route (not shipped, flagged for the user's confirmation because the request said all 26 pages); the root page's signed-out rule and four documented rules; every excluded command and its control; the five added list routes; the read-only detail views the prototype does not draw (`worker.describe`, `nexus-endpoint.describe`, the standalone pages and `workflow-chain` as reads); the `Recent namespaces` list replaced by `namespace.list`; the `Example` controls and sample-only captions (the unfiltered-attributes caption and the `Worker version, example` label); and `Kept by this app` read as tab-local history.
- The generator, run on an empty `packages/components/src/pages`, emits `generated/links.ts` typed for all 24 page ids, and `pnpm --filter @temporal-toolkit/components run typecheck` exits 0.
- A component test renders `packages/components/test/host/fixtures/link-or-text.svelte` (a fixture, because no page exists yet) and proves it renders a link only when `host.links[<id>]` returns a string and text otherwise.
- `grep -rnE "location\.hash|\[\[" packages/components/src` exits 1.
- A unit test reading `packages/components/package.json` asserts the peer dependencies `svelte` `~5.58.0`, `temporal-svelte`, `temporal-web` and `@lostgradient/cinder` and `sideEffects` equal to `["**/*.css"]`.
- `pnpm --filter @temporal-toolkit/components run test:unit` exits 0 and its report lists both Vitest projects `logic` and `component`.

### M0-G: Operator reference and catalog fixes

Files: `packages/temporal-cli/src/operator-catalog.ts`, `documentation/operator-reference.md` (generated), `tooling/generate-operator-reference.ts` only if the generator needs it.

`application.describe` is defined in `packages/temporal-web/src/application-manifest.ts` but is absent from `documentation/operator-reference.md` (grep count 0, confirmed) because the reference is built from `operatorCatalog()`, which does not list the manifest operation. The fix belongs in the catalog source. It is built early because the Start dialog (M2) and Messages (M3) depend on it. `check-ui-operation-ids.ts` does not wait for it: its source of truth is the union of `operatorCatalog()` (from `packages/temporal-cli/dist/operator-catalog.js`) and `applicationManifestOperation.descriptor.id` (from `packages/temporal-web/dist/index.js`). Once G lands the second source is redundant, and the checker keeps both.

Acceptance:

- `grep -c "application.describe" documentation/operator-reference.md` prints a number of at least 1.
- `pnpm reference:generate` exits 0 and `pnpm reference:check` exits 0.
- The catalog contract test (`packages/temporal-cli/test/operator-discovery.contract.test.ts`) gains an assertion that `application.describe` is listed, and `pnpm --filter temporal-cli run test:contracts` exits 0.

### M0-B: App scaffold, Cinder link, shell and switchers

Files: `applications/temporal-ui/vite.config.ts`, `applications/temporal-ui/tsconfig.json`, `applications/temporal-ui/vitest.config.ts`, `applications/temporal-ui/src/app.html`, `applications/temporal-ui/src/app.d.ts`, `applications/temporal-ui/src/app.css`, `applications/temporal-ui/src/routes/+layout.svelte`, `applications/temporal-ui/src/routes/+layout.server.ts`, `applications/temporal-ui/src/routes/[...unbuilt]/**`, `applications/temporal-ui/src/lib/shell/**`, `applications/temporal-ui/src/lib/guards.ts`, `applications/temporal-ui/src/lib/host.ts`, `applications/temporal-ui/test/shell/**`, `applications/temporal-ui/test/cinder/**`, `tooling/ensure-cinder-generated.ts`, `tooling/check-single-svelte.ts`, `tooling/check-cinder-overrides.ts`.

The Playwright spec for the shell and switchers is H's, because the Playwright configuration and stub helper are D's. B proves the same behavior with Vitest tests and `curl`.

Acceptance:

- `pnpm install` exits 0 and `readlink -f applications/temporal-ui/node_modules/@lostgradient/cinder` prints `/Users/stevekinney/Developer/corvidae/components/cinder`.
- `pnpm --filter @temporal-toolkit/components run build` exits 0 under Node 22.23.2.
- `node tooling/check-single-svelte.ts` exits 0 (one Svelte version in the build's source maps, one resolved path for the three importers).
- Negative control: `node tooling/check-single-svelte.ts --negative-control` builds a scratch variant in which a pre-enforced resolver plugin forces every import of `svelte` and `svelte/*` made from files under Cinder's real path to Cinder's own `node_modules/svelte` (5.57.1), so a second runtime is guaranteed, and the check exits non-zero on it. If the variant still reports one version, the check does not prove anything and the workstream stops and reports.
- A Vitest component test in `applications/temporal-ui/test/cinder/` (using `applications/temporal-ui/vitest.config.ts` with the same dedupe and alias) renders a Cinder component that calls `getContext` or `createContext` (selected by grepping Cinder source and recorded in the test) inside a kit component and passes with zero console errors.
- `pnpm --filter @temporal-toolkit/components run dev` serves `/connections` (the placeholder) with HTTP 200 under Node 22.23.2; the first request may take up to 120 s and the check waits for it explicitly. SvelteKit dev SSR may inline CSS, so the stylesheet assertion runs against `vite preview` of the build: the document links a stylesheet whose text contains `@layer cinder.tokens` (curl and grep exit 0).
- A Vitest component test (real Chromium) asserts an override rule inside `@layer app.overrides` wins over its Cinder target and that a Cinder utility class computes its documented style (the first test fixes whether the extra `utilities.css` import is needed).
- `node tooling/ensure-cinder-generated.ts` exits 0, and a scratch-copy test removes `tokens-base.css` from a temporary copy of Cinder and shows it is regenerated.
- `node tooling/check-cinder-overrides.ts` exits 0.
- Vitest tests in `applications/temporal-ui/test/shell/`: the connection switcher lists the profiles returned by `+layout.server.ts`; the namespace switcher lists a stubbed `namespace.list`; choosing a connection yields `/connections/<id>/namespaces`; choosing a namespace on a route with namespace-specific parameters yields that namespace's attention route and otherwise keeps the route id; the navigation model has the six groups and the `All pages` collapsible label at 390 px (the browser-level behavior is asserted by H).
- Cookie ownership: `+layout.server.ts` writes `temporal-ui-last-namespace.<connectionId>` (the id passed through `encodeURIComponent`) with `cookies.set` whenever the route carries both `connectionId` and `namespace`, `httpOnly`, `sameSite: 'lax'`, `path: '/'`. A unit test calls the load function with and without a namespace parameter and asserts the `set` call and its absence. M1-A tests the read side.
- The catch-all's `load` function, unit-tested for each of the 25 registry patterns and each `listPattern`, returns `data-route-status="unbuilt"` data with the route id, and returns 404 for an unknown path. `curl` against `vite preview` confirms three of them end to end.
- `pnpm --filter @temporal-toolkit/components run typecheck` exits 0.

### M0-C: Gateway mount, connection registry and local trust

Files: `applications/temporal-ui/src/hooks.server.ts`, `applications/temporal-ui/src/routes/temporal/[connectionId]/+server.ts`, `applications/temporal-ui/src/lib/server/**`, `applications/temporal-ui/test/server/**`. The live gateway spec under `applications/temporal-ui/tests/live/gateway/**` is H's, because it needs D's live setup project.

Acceptance:

- A unit test posts a `workflow.count` envelope through the route handler with a recording executor and the recorded call carries the path's `connectionId`, the cookie's `authorizationKey` and the claimed namespace.
- A unit test builds the real `createTemporalOperator` executor over a spy client and posts an envelope whose claimed `connectionId` or `authorizationKey` differs from the authenticated scope. The executor rejects it (`packages/temporal-web/src/server/execute.ts` compares the claimed scope to the `RequestContext`) with an `UNAUTHENTICATED` envelope, and the spy records zero client calls. The route does not inspect the body: connection selection comes from the path.
- A unit test with a valid session and a path `connectionId` not in the registry receives `UNAUTHENTICATED`.
- A unit test rotates the session cookie and shows an old `authorizationKey` receives `UNAUTHENTICATED`.
- `localTrustAuthorization` unit tests: allows any namespace on the request's connection, denies a resource carrying another `connectionId`, denies `cluster` resources when the profile does not permit them, and is a replaceable function (the route takes it by parameter, covered by a test that injects a denying hook and sees `FORBIDDEN`).
- A unit test posts a command without an `Origin` header and receives HTTP 403 with code `FORBIDDEN`, and a body above 1 MiB is rejected with `INVALID_INPUT` before any executor call.
- The registry's `closeAll()` calls `close()` on every connection exactly once, asserted with an injected connection factory spy, and the app registers `closeAll` on adapter-node's `sveltekit:shutdown` event, asserted by a unit test on the hook registration. No timing-based process test is used.
- A unit test shows that a claimed namespace not in the profile's reachable set is still allowed under local trust, so the permissive limit is explicit and tested.
- `grep -rn withConfiguredTemporalOperator applications/temporal-ui/src/lib/server` exits 1.

### M0-F: Shared data layer and shared components

Files: `packages/components/src/resources/**`, `packages/components/src/components/**`, `packages/components/test/resources/**`, `packages/components/test/components/**`. The stubbed `PlanReview` spec under `applications/temporal-ui/tests/stubbed/plan-review/**` is H's, because it needs D's harness and the app.

Components: `address`, `status-badge`, `fit-table`, `status-text`, `capability-reason`, `plan-review`, `inline-confirm-flow`, `worker-presence`. Resources: `read-operation`, `command-operation`, `capability-resource`, `plan-resource`, `reconcile-policy`.

Acceptance:

- `read-operation` unit tests: a scope change drops the previous result, an authorization failure wipes the result, a read error with a prior result becomes a refresh error and keeps the result.
- A unit test covers every capability kind the prototype `capabilityKind` defines (thirteen) with its precedence, one assertion per kind, and a test that every status word of the prototype `toneOf` map resolves to a tone.
- A component test renders `CapabilityReason` for each kind whose prototype `capabilityCopy[kind].blocks` is true as a disabled control with the reason text and finds no `select` element.
- A component test renders `PlanReview` against an in-memory transport: prepare, show, two-press confirm, then apply sends `confirm` equal to the digest; an expired plan, a changed target and a `FORBIDDEN` plan-required result each render their prototype copy; `UNKNOWN_OUTCOME` renders a link to the command journal host link and zero buttons with retry text.
- `reconcile-policy` unit test: a command resolved as `UNKNOWN_OUTCOME` triggers `receipt.reconcile` exactly once and never an automatic second dispatch of the original command.
- `grep -rnE "hostPolicy|planOnly" packages/components/src` exits 1.

### M0-D: Test harness and live server setup

Files: `tooling/playwright.temporal-ui.config.ts`, `tooling/temporal-ui-live-setup.ts`, `tooling/temporal-ui-live-teardown.ts`, `tooling/temporal-ui-live-profile.json`, `tooling/check-ui-ports-released.ts`, `fixtures/temporal/ui-scratch.ts`, `applications/temporal-ui/tests/support/**`, `applications/temporal-ui/tests/stubbed/harness/**`, `applications/temporal-ui/tests/live/harness/**`, `applications/temporal-ui/tests/visual/shell/**`.

The live setup starts the server with the `standard` feature profile of `tooling/toolchain.json`: `WorkflowPauseEnabled=true`, `workflowRulesAPIsEnabled=false`, `nexusoperation.enableStandalone=false`, standalone-activity operator commands enabled. The `preview` profile (rules and standalone Nexus enabled, pause disabled) is not used by any spec. Consequently workflow rules (M4-D) and standalone Nexus (M2-D) behavior, and every `not advertised` variant, are stubbed-only by design, while pause (M3-E) and standalone activities may be exercised live.

Acceptance (every Playwright command is `env -u NO_COLOR -u FORCE_COLOR playwright test --config tooling/playwright.temporal-ui.config.ts` after `pnpm --filter @temporal-toolkit/components run build`; the root `test:browser` edit is H's):

- `playwright test --config tooling/playwright.temporal-ui.config.ts --list` names the projects `temporal-ui-live-setup`, `temporal-ui-live`, `temporal-ui-live-teardown`, `temporal-ui-stubbed` and `temporal-ui-visual`, while the untouched `tooling/playwright.config.ts` still lists the two fixture suites.
- `gateway-stub.ts` throws in a unit test when a stubbed response fails its operation's output schema.
- `layout-assertions.ts` negative controls: a page with two overlapping buttons makes `assertNoOverlap` fail, a page with a 2000 px wide child fails the horizontal-scroll check, an svg with zero size fails the chart check.
- The visual project runs the shell at 390x844 and 1280x800 in light and dark (four results), all pass, and four screenshots are written under `test-results/`.
- The live setup project fails with a message that names the missing prerequisite when `go` is not on `PATH` (negative control with a scrubbed `PATH`), and otherwise starts the server, seeds it, and `pnpm fixtures:verify` exits 0 against it.
- A spec in the teardown project asserts that a connection to the dedicated Temporal port (read from the live profile) is refused after the server stops. The preview servers on 4175 and 4176 are Playwright `webServer` entries, which Playwright stops only after every project and teardown has finished, so no in-run spec can observe them closed. Their release is asserted by a separate step: after the Playwright command exits, `node tooling/check-ui-ports-released.ts` exits 0 (connections to the Temporal port, 4175 and 4176 are all refused). H's `test:browser` runs that script after the Playwright command.
- `ui-scratch.ts` unit-tests its create and cleanup helpers against the live server (create a scratch namespace, schedule and workflow, stop and restart the seeded worker, then remove everything it made), and `pnpm fixtures:verify` still exits 0 afterwards.
- An identifier round-trip spec requests the placeholder route with an identifier containing `/`, `%`, a space and a non-ASCII character and asserts the placeholder reports the decoded identifier.

### M0-H: Root gates, checkers and integrated specs

Files: root `package.json` (`lint`, `verify`, `pack:local`, `test:browser`, `test:unit` extensions), `tooling/check-ui-residue.ts`, `tooling/check-ui-routes.ts`, `tooling/check-ui-scope.ts`, `tooling/check-ui-operation-ids.ts`, `tooling/check-design-audit.ts`, `tooling/check-design-review.ts`, a `tooling/check-ui-*.test.ts` unit test per checker (run with `tsx --test`, and added to `test:unit`), `applications/temporal-ui/tests/stubbed/shell/**`, `applications/temporal-ui/tests/live/gateway/**`, `applications/temporal-ui/tests/stubbed/plan-review/**`.

Acceptance:

- The root `lint` script text contains `applications/temporal-ui`, and `pnpm lint` exits 0. A probe of `oxlint` with a nonexistent path exited 0 in this plan's research, so lint does not fail on a missing directory, but the criterion runs after B, when the directory exists.
- `verify` contains `node tooling/check-ui-residue.ts`, `check-ui-routes`, `check-ui-scope`, `check-ui-operation-ids`, `check-cinder-overrides`, `check-single-svelte` and the second Playwright configuration plus `node tooling/check-ui-ports-released.ts` (asserted by grep on `package.json`). Every script it names exists at H's start, so `pnpm verify` is never broken by an unwritten script. `verify` and `typecheck` need Bun and the corvidae checkout until M5-D, so hosted CI cannot run them before then (see CI policy).
- `test:browser` runs both Playwright configurations in sequence and then `check-ui-ports-released.ts`.
- The new `pack:local` script packs `@temporal-toolkit/components` as well as the four existing packages (the script text contains `--dir packages/components pack`), and `pnpm pack:local` exits 0, because kit and app now build.
- `node tooling/check-ui-residue.ts` exits 0 on the clean tree and exits non-zero on a scratch file under `packages/components/src` containing `sampleRuns`. Its patterns are exact and each has a positive and a negative unit test (see Testing strategy, residue guard).
- `node tooling/check-ui-operation-ids.ts` exits 0, and exits non-zero on a scratch source containing `'workflow.cancel'`.
- `node tooling/check-ui-scope.ts` exits 0 on the committed files and non-zero when a `drawn` value disagrees with the scope rule.
- `node tooling/check-design-audit.ts --routes none` exits 0, and a unit test shows an unmapped design row and a mapped title absent from every spec each fail it.
- `node tooling/check-design-review.ts --routes none` exits 0, and a unit test shows a missing verdict, a `departure` outside `packages/components/accepted-departures.json` and an unknown row id each fail it.
- Playwright (stubbed project): at 1280 px a `SideNavigation` lists the six groups and at 390 px a `Collapsible` labelled `All pages`; the connection switcher lists the profiles and the namespace switcher lists a stubbed `namespace.list`; choosing each changes the URL and a reload keeps the choice; a namespace choice on a namespace-parameter route lands on that namespace's attention route; the catch-all serves each of the 25 registry patterns and both pattern forms with `data-route-status="unbuilt"` and `data-route-id`, and returns 404 for an unknown path.
- Playwright (live project, request only): `workflow.count` through the gateway mount against the seeded server returns a success envelope with a numeric count.
- Playwright (stubbed project): the `PlanReview` flow through a placeholder host page: prepare, show, two-press confirm, then apply sends `confirm` equal to the digest taken from the intercepted request body, and `UNKNOWN_OUTCOME` renders no retry control.

Verification for M0:

- `mise exec node@22.23.2 -- node --version` prints `v22.23.2`
- `pnpm install --frozen-lockfile`
- `pnpm run build`
- `pnpm run typecheck`
- `pnpm lint`
- `pnpm format:check`
- `pnpm test:unit`
- `pnpm reference:check`
- `pnpm test:browser`
- `node tooling/snapshot-prototype-routes.ts --check`
- `node tooling/check-ui-residue.ts && node tooling/check-ui-routes.ts && node tooling/check-ui-scope.ts && node tooling/check-ui-operation-ids.ts && node tooling/check-single-svelte.ts && node tooling/check-cinder-overrides.ts`
- `node tooling/check-design-audit.ts --routes none && node tooling/check-design-review.ts --routes none`

## M1: Connections

Routes: `root`, `connections`, `namespaces`, `nexus-endpoints` (list and detail), `clusters`, `command-journal`. Link-resolution criteria in this milestone cover only these route ids. Links from these pages to later routes (a namespace's attention page, the Executions search) must render the placeholder (`data-route-status="unbuilt"`) and the criterion asserts that, so no M1 criterion depends on a later milestone.

Dependencies: all four workstreams start in parallel on M0's frozen shared code.

### M1-A: Root redirect, connections and doctor

Files: `packages/components/src/pages/connections/**`, `packages/components/test/pages/connections/**`, `applications/temporal-ui/src/routes/+page.server.ts`, `applications/temporal-ui/src/routes/root-redirect.ts` (the redirect rules, kept outside the M0-C server directory), `applications/temporal-ui/src/routes/connections/+page.svelte`, `applications/temporal-ui/test/root/**`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/connections/**`, `applications/temporal-ui/tests/{stubbed,design-audit}/root/**`.

Acceptance:

- Root redirect, three unit tests with injected `listNamespaces`: two connections goes 302 to `/connections`; one connection with one namespace goes to that namespace's attention route; a remembered-namespace cookie whose namespace is still listed goes there; a remembered namespace that is gone falls through to `/connections`.
- The signed-out rule is not built (local trust): the design audit file for `root` maps that state to the text `Not applicable under local trust` and the exclusion is in the "Needs design" list. The prototype's root page also documented four rules as page content. Under the user decision the redirect is the whole page, and this departure is reported.
- Live spec: the seeded profile row shows a Healthy badge, its address and a namespace link whose `href` equals `/connections/<id>/namespaces/<name>`.
- Stubbed specs, one per prototype state (see `route-manifest.json` for `connections`): a failing doctor check names the check and skips later checks, skipped checks, a connection that cannot list namespaces shows `Not known until it answers`, the 20-check cap message, and each of the thirteen capability kinds renders its copy.
- The page issues only `connection.doctor`, `connection.capabilities`, `namespace.list`, `server.health`, `server.system-info` and `server.cluster-info` (asserted from intercepted request bodies).
- Capability rows render `Advertises Schedules` or `Does not advertise Schedules` from the capability entry's `serverSupport.state`, and the caption that server software support never overrides the host's own evidence is present (stubbed both ways).
- The prototype's hard-coded `Recent namespaces` list is replaced by a GroupedList built from `namespace.list` of the selected connection, the remembered namespace (cookie written by M0-B) first; a test with two different stubbed lists shows no hard-coded name appears, and the replacement is in `packages/components/accepted-departures.json`.
- Profile detail shows credential paths and never file contents (a stub whose token file contains a marker string: the page text contains the path and not the marker).
- `node tooling/check-design-audit.ts --routes connections,root` exits 0; the visual project passes for `connections` at 390 and 1280, light and dark.

### M1-B: Namespaces

Files: `packages/components/src/pages/namespaces/**`, `packages/components/test/pages/namespaces/**`, `applications/temporal-ui/src/routes/connections/[connectionId]/namespaces/+page.svelte`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/namespaces/**`.

Acceptance:

- Live spec lists the seeded namespaces from `namespace.list` with archival state, and links only rows in state `Registered`.
- Delete uses `PlanReview` with `namespace.delete`; a `Deleting` row shows `Already deleting` and no action. A live test deletes a scratch namespace created through the fixture package and `namespace.list` no longer contains it.
- Stubbed states: listing grant missing, a namespace being deleted, an expired or changed deletion plan, an action held back by a capability result.
- No control for `namespace.register` exists: the prototype's `Register namespace` button has no designed form. The page renders no such button, and a stubbed test asserts zero requests to `namespace.register` and no control with that label.
- Design audit and visual checks as in M1-A for `namespaces`.

### M1-C: Nexus endpoints and clusters

Files: `packages/components/src/pages/nexus-endpoints/**`, `packages/components/src/pages/clusters/**`, their `packages/components/test/pages/<id>/**`, `applications/temporal-ui/src/routes/connections/[connectionId]/nexus-endpoints/+page.svelte`, `applications/temporal-ui/src/routes/connections/[connectionId]/nexus-endpoints/[endpointId]/+page.svelte`, `applications/temporal-ui/src/routes/connections/[connectionId]/clusters/+page.svelte`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/{nexus-endpoints,clusters}/**`.

Acceptance:

- Nexus endpoints: list from `nexus-endpoint.list`; the detail route reads `nexus-endpoint.describe` with the `endpointId` parameter (request body asserted); the stale-version state renders its copy (stubbed); delete via `PlanReview`; worker versus external target renders both (stubbed). `nexus-endpoint.create` and `nexus-endpoint.update` are not issued (no designed form), asserted by zero matching requests and no `New endpoint` control.
- Clusters: list; `This server` row has no actions; `Not replicating` warning; the repeating-cursor `INVALID_RESPONSE` state; remove via `PlanReview`. `cluster.connect` is not issued and no `Connect cluster` control exists.
- Router tests: both the list route and the detail route resolve for `nexus-endpoints`, and `/nexus-endpoints/` with an empty parameter is the list.
- Design audit for both ids exits 0; visual checks pass for both ids at 390 and 1280, light and dark.

### M1-D: Command journal

Files: `packages/components/src/pages/command-journal/**`, `packages/components/test/pages/command-journal/**`, `applications/temporal-ui/src/routes/connections/[connectionId]/command-journal/+page.svelte`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/command-journal/**`.

Acceptance:

- Filters All, Not yet observed and Rejected each change the row set (three stubbed assertions).
- An unconfirmed start without a run id shows `Unresolved: no run ID` and a link whose placeholder is the Executions route (`data-route-id="executions"`, unbuilt in this milestone).
- An unknown outcome entry shows reconcile before retry and no retry control. The reconcile result copy contains `does not prove that this request caused it`.
- A host without a receipt store (`receipt.list` returns `not-installed`) renders the Callout and disables inspect. The prototype's `Kept by this app` fallback is implemented as the current tab's command-tracker history only, and this reading of that state is reported for confirmation.
- Live spec: a `workflow.start` issued through the gateway appears as an entry after reload with receipt state `accepted`, and the entry survives a restart of the preview server (the receipt directory is on disk).
- Design audit and visual checks as above.

Verification for M1:

- `mise exec node@22.23.2 -- node --version` prints `v22.23.2`
- `pnpm install --frozen-lockfile`
- `pnpm run build`
- `pnpm run typecheck`
- `pnpm lint`
- `pnpm format:check`
- `pnpm test:unit`
- `pnpm reference:check`
- `pnpm test:browser`
- `node tooling/check-ui-residue.ts && node tooling/check-ui-routes.ts && node tooling/check-ui-scope.ts && node tooling/check-ui-operation-ids.ts && node tooling/check-single-svelte.ts && node tooling/check-cinder-overrides.ts`
- `node tooling/check-design-audit.ts --routes root,connections,namespaces,nexus-endpoints,clusters,command-journal`
- the recorded design review at `documentation/temporal-ui/evidence/m1/design-review.md`, checked by `node tooling/check-design-review.ts --routes <this milestone's routes>` (no `departure` outside `packages/components/accepted-departures.json`)

## M2: Namespace pages

Routes: `attention`, `project-status`, `executions`, `workflow-chain`, `standalone-activity`, `standalone-nexus`. Link-resolution criteria cover routes that exist after M2 (M1 routes plus these six). Links to run pages (M3) and platform pages (M4) must render the placeholder and are asserted as such.

Dependencies: all four workstreams parallel.

### M2-A: Executions

Files: `packages/components/src/pages/executions/**` (including `components/` for the controls above the rows, the Add filter flow, the phone's Filter sheet, the Views and More menus and the start dialog), `packages/components/test/pages/executions/**`, `applications/temporal-ui/src/routes/connections/[connectionId]/namespaces/[namespace]/executions/**`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/executions/**`.

Acceptance:

- Live spec: the seeded namespace lists its seeded workflows; `?query=` round-trips through `createVisibilityNavigation` and survives a reload.
- Load more appends the next page without duplicating `referenceKey` (stubbed, row count 25 then 50).
- Saved views (`view.list`, `view.run`, `view.save`, `view.delete`, `view.export`, `view.import`): list, run, save (name must match `^[a-z0-9][a-z0-9-]{0,63}$` and an invalid name sends no request), delete via inline confirm, export (at most 100 views and 512 KiB), import with checksum verification and existing names skipped (stubbed, one assertion each). A built-in view cannot be changed or deleted.
- A host with no views directory says so in the Views and More menus: one plain sentence, then `--views-directory PATH` as a small monospace suffix, with the export, import and save items disabled and saying why. There is no Callout and no example Toggle.
- The Add filter flow builds a clause per attribute type from `namespace.search-attributes` (an attribute, an operator in plain words, a value control that follows both) and treats an unknown type conservatively (stubbed). Add filter is never disabled: a missing or wrong value is explained under its field, and focus goes there.
- Start dialog: typed form from `application.describe`; plain inputs without a manifest; raw JSON with the warning; arguments the manifest rejects send zero POSTs; a successful start sends `workflow.start` and shows the `Start request sent` Callout stating the run id is not yet known. Live: start a seeded workflow type and find it by `WorkflowId`.
- Selecting rows and pressing the docked `Start a batch on N` action links to the batches route with the selected workflow ids in the URL (asserted from the link `href`; in M2 the target is the batches placeholder). The `batch.start` plan request body carrying those ids is asserted in M4-A.
- Exact-Run details (the More menu's "Add exact-Run details", disabled with its reason until a view is chosen) show at most 20 exact-run rows with observed, forbidden, missing, other and skipped counters (stubbed).
- The Standalone activities and Nexus operations segments show counts from `standalone-activity.count` and `standalone-nexus.count`, and the prototype's `separately enabled server feature` copy renders when the server does not enable them (stubbed both ways). Archive search and signal-with-start are not drawn and not built: zero requests to `archival.workflow-search` and `workflow.signal-with-start`.
- Page-coded states (stubbed, one assertion each): a query the server rejects shows the server's message and keeps the typed query; no results renders the EmptyState; a `TemporalWorkerDeploymentVersion = '<name>:<build>'` query shows the pinned builds read from each row's attribute (two different builds in two stubs, never a literal build); a `TemporalScheduledById = '<id>'` query shows the schedule link when `host.links.schedules` exists and text otherwise; the sample-only `Example rows` caption does not exist (grep) and a clause on an attribute absent from `namespace.search-attributes` shows the typed filter's warning instead.
- `packages/components/src/lib/batch-selection.ts` encodes and decodes the selected workflow ids for the batches URL, with a unit test for round trip, the 100-id cap and ids containing `/`, `%` and non-ASCII characters. The Start-a-batch link's `href` is asserted to decode to exactly the selected ids, which is the only M2 check of the plan side; M4-A asserts the `batch.start` plan body.
- Design audit passes for `executions`; visual passes with a dense 25-row stub.

#### Executions control-area redesign

The owner approved the redesign of the control area above the Executions rows on 2026-11-26 ("Yes, build it"). It replaces the saved-views bar, the enrichment toggle row, the `FilterBar` and the Collapsible typed filter. The Visibility query string is the single state: the kinds, the applied chips, the shortcut chips and Add filter are projections of it, and every change writes the whole text back. Each row is binary and is held by the spec named beside it (all under `applications/temporal-ui/tests/stubbed/executions/`, at 1280 and 390 on a touch screen, unless a row says otherwise).

| Row | What is true | Held by |
| --- | --- | --- |
| R01 | No Collapsible, saved-views bar, View select or enrichment toggle row on the page | `executions.spec.ts` (the page has no Collapsible) |
| R02 | The header shows the title, the count as its status, Views, More and Start workflow: one line at 1280, two lines at 390 | `controls.spec.ts` (header, wide and phone) |
| R03 | The kinds show Workflows, Activities and Nexus with their counts, zero included | `controls.spec.ts` (the kinds) |
| R04 | Applied chips first in query order, then the shortcuts, then Add filter, always last and visible | `controls.spec.ts` (the applied chips come first) |
| R05 | A shortcut that does not fit drops out, nothing folds into a menu, Add filter reaches every attribute | `controls.spec.ts` (a shortcut that does not fit) |
| R06 | A wide applied chip is capped with an ellipsis, its remove control keeps its size, and Add filter stays on row one at 1280 | `controls.spec.ts` (a wide applied chip) |
| R07 | A full-width monospace query box; editing it updates the chips and editing a chip updates it | `controls.spec.ts` (the query box), `states.spec.ts` (round trip) |
| R08 | On a phone the Filter N button sits beside the box; its sheet lists the applied filters first, each once with a 44px remove control, then the add rows | `controls.spec.ts` (the Filter button) |
| R09 | On a phone with filters applied the box caps at two whole lines, with no part of a third showing, and scrolls inside | `controls.spec.ts` (two lines) |
| R10 | One Status picker layout and anchor below the box, applied or not, with muted counts | `controls.spec.ts` (the Status picker) |
| R11 | The Add filter popover opens below the box; the attribute list shows monospace names with types; loading and failed are real, with a working Try again | `controls.spec.ts` (below the query box), `filters.spec.ts` (attributes) |
| R12 | An unreported attribute's caption names it in monospace | `states.spec.ts` (unreported attribute) |
| R13 | Views menu: human titles; with no views directory a plain sentence then the flag as a small monospace suffix | `views.spec.ts`, `states.spec.ts` (no views directory) |
| R14 | More menu: enrichment, import and export; a disabled item says why | `states.spec.ts` (exact-Run details, no views directory) |
| R15 | The empty state's action is centred under its text | `controls.spec.ts` (an empty state centres its action) |
| R16 | Phone cards: the checkbox is on the Workflow ID line and no line holds only a checkbox | `controls.spec.ts` (a card holds its checkbox) |
| R17 | Height budget with no filters: 240px or less at 1280, 300px or less at 390, from the viewport top to the table top | `controls.spec.ts` (the budget, wide and phone) |
| R18 | 44px touch targets at 390 on every control, below the fold included | `controls.spec.ts` (every control reaches 44px, and the Add filter sheet with its attribute list open: each listed row is 44px under 640px, `gap:combobox-option-touch`), and the touch checks every route runs |
| R19 | Escape closes each popover in one press and returns focus to its opener; Delete lands on the next chip; an add lands on the new chip; the last removal lands on Add filter | `controls.spec.ts` (Escape; Delete) |
| R20 | The no-JavaScript first paint shows the query with nothing clipped mid-line and no overflow at 390 and 1280. The two-line cap on a phone applies from the first paint, in CSS, so the server's box and the hydrated box are the same height and the table does not move at hydration; a reader without script scrolls the box to read all of it, and the full text is one tap away in the Filter sheet once the app runs | `controls.spec.ts` (without JavaScript: whole lines, the box scrolls; hydration does not move the page: the box height and the first row's top are equal within 0.5px between the script-off paint and the hydrated paint at 390 with three clauses) |
| R21 | Batches' Add filter uses the same markup and behaviour | Met in M4-A (deferred to it by the owner on 2026-11-27). The Batches start form opens `components/add-filter.svelte` itself, in the same popover below its button (`pages/batches/components/query-filter.svelte`). `tests/stubbed/batches/batches.spec.ts` holds it: `the Add filter panel is the Executions page's own` compares the two panels' markup, and `the query box is monospace and Add filter writes a clause onto the query` builds a clause with the same attribute, operator and value flow as `filters.spec.ts` |
| R22 | No horizontal scroll at 320, 390, 768, 1280 and 1920, light and dark | `controls.spec.ts` (nothing scrolls sideways) |

Owner decisions applied: the height budget above, with the box capped at two lines on a phone and the full text one tap away in the sheet; Load more, a wide chip and the Status counts as the last prototype review left them; the phone kinds are one switcher named "Show" (the owner's earlier "Show: Workflows" wording for the folded select now names the switcher). On a phone the stacked cards select all from the More menu, because a row of its own would put the table over the 300px budget. "Select all runs shown" in the phone More menu is an owner-approved departure from the prototype (2026-11-27). On a touch screen only the rows of a stacked card that hold a link take 44px; Status and Duration stay a line. The rhythm guard's Executions exemption is removed, so R1 to R9 measure the control area.

### M2-B: Attention and project status

Files: `packages/components/src/pages/attention/**`, `packages/components/src/pages/project-status/**`, matching `packages/components/test/pages/**`, `applications/temporal-ui/src/routes/connections/[connectionId]/namespaces/[namespace]/+page.svelte`, `applications/temporal-ui/src/routes/connections/[connectionId]/namespaces/[namespace]/status/+page.svelte`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/{attention,project-status}/**`.

Acceptance:

- Each of the five Attention rows is computed from an operation response: changing a stubbed count changes the rendered count, one assertion per row (five).
- Calm state: `Nothing needs you in <namespace>` EmptyState when all counts are zero (the namespace name is the scope's, not a literal).
- Stale counts show the Spotlight caveat `Counts come from Visibility, which can lag the server by a few seconds`, and the `trailing` source and age on each row comes from the response, not a literal (stubbed with two ages).
- Views behind these: with a views directory, `view.list` renders built-in views (`Built in, read-only`) and saved ones with their window, each linking to Executions with `?view=<name>`; without one, the Callout `Saved views are not configured here` names `--views-directory PATH`, each row links to the plain query, and no example Toggle exists (stubbed both ways).
- Enrichment: the toggle runs the view with exact-Run details; the table shows at most 20 rows (a 30-row stub renders 20) and rows that are not authorized or not found render as their own rows without hiding the view's other rows; the caption states the first N shown (stubbed, one assertion each for 20-row cap, not-authorized row and not-found row).
- Project status: snapshot of at most 4 queues and 8 runs with the checkbox disabled at the limit, `Refresh to include it` after a selection change, partial answers with per-child time or error, no doctor handler renders `needs host configuration` and not a failure, an all-failed state, and `FORBIDDEN`, `NOT_FOUND` and `DEADLINE_EXCEEDED` codes (one stubbed assertion each). `Take a new snapshot` is one button and no scenario Select exists.
- Live spec: Attention for the seeded namespace renders without error, every link whose target route id is built in this milestone returns HTTP 200 and renders that page's heading, and every other link renders the placeholder.
- Design audit for both ids exits 0; visual checks pass.

### M2-C: Workflow chain

Files: `packages/components/src/pages/workflow-chain/**`, `packages/components/test/pages/workflow-chain/**`, `applications/temporal-ui/src/routes/connections/[connectionId]/namespaces/[namespace]/workflows/[workflowId]/+page.svelte`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/workflow-chain/**`.

Acceptance:

- The page reads `workflowId` from its prop (a test renders two ids and sees two titles).
- A trace stopped at its limit shows the Callout naming `maxRuns` and `maxEventsPerRun`; a complete trace; a running chain shows `Current run`; build-change separators appear only between runs whose builds differ and builds come from `workflow.describe`, not a literal; earlier runs aged out of retention shows the unknown-build state; a run that has not completed a workflow task shows its state (stubbed).
- Edge table rows link to the establishing run's history route with `?event=<id>`; in M2 those links render the placeholder, asserted by `data-route-id="run-history"`.
- A unit test fixes the rule: a workflow id links to the chain page when `workflow.trace` returns more than one run and otherwise to Executions filtered by `WorkflowId`.
- Design audit and visual checks pass.

### M2-D: Standalone activity and Nexus operation

Files: `packages/components/src/pages/standalone-activity/**`, `packages/components/src/pages/standalone-nexus/**`, their tests, `applications/temporal-ui/src/routes/connections/[connectionId]/namespaces/[namespace]/activities/[activityId]/runs/[runId]/+page.svelte`, `applications/temporal-ui/src/routes/connections/[connectionId]/namespaces/[namespace]/nexus-operations/[operationId]/runs/[runId]/+page.svelte`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/{standalone-activity,standalone-nexus}/**`.

Acceptance:

- Both pages issue `standalone-*.describe` with the `activityId` or `operationId` and `runId` props (request bodies asserted).
- Standalone activity: the retrying state shows attempt N of M, next attempt time and last error; the result placeholder holds until `standalone-activity.result` resolves; cancel, terminate, reset and delete go through `PlanReview` or the direct path per capability (stubbed). Pause, resume and update-options are not built (not drawn); zero matching requests.
- Standalone Nexus: completed state, callback empty state `None, started directly`, cancel and terminate by capability, delete via plan (stubbed).
- A server that does not enable standalone activities shows the capability reason, and Nexus's separate gate shows its own (stubbed).
- Design audit and visual checks pass.

Verification for M2:

- `mise exec node@22.23.2 -- node --version` prints `v22.23.2`
- `pnpm install --frozen-lockfile`
- `pnpm run build`
- `pnpm run typecheck`
- `pnpm lint`
- `pnpm format:check`
- `pnpm test:unit`
- `pnpm reference:check`
- `pnpm test:browser`
- `node tooling/check-ui-residue.ts && node tooling/check-ui-routes.ts && node tooling/check-ui-scope.ts && node tooling/check-ui-operation-ids.ts && node tooling/check-single-svelte.ts && node tooling/check-cinder-overrides.ts`
- `node tooling/check-design-audit.ts --routes attention,project-status,executions,workflow-chain,standalone-activity,standalone-nexus`
- the recorded design review at `documentation/temporal-ui/evidence/m2/design-review.md`, checked by `node tooling/check-design-review.ts --routes <this milestone's routes>` (no `departure` outside `packages/components/accepted-departures.json`)

## M3: Run pages

Routes: `run-now`, `run-history`, `run-failure`, `run-messages`, `run-payloads`, `run-actions`. Links to platform routes (M4) render the placeholder.

Process: build Now as the vertical slice first (M3-A's frame and shared run components, and M3-B's Now page, with its stubbed, visual and design-audit specs passing), then the remaining pages fan out: History, Failure, Payloads, Messages and Actions start from the slice's frame and components, so a correction to the slice is made once and not in five pages. The slice was built first and reviewed. The owner's per-milestone review is replaced by the final review (see "Review process" at the start of this plan).

Dependencies: M3-A first (the frame and shared run components), then the Now slice and its review. B (History), C, D and E start after the review.

### Shared rules before any run page

These landed on the branch before any run page, because every page depends on them and none of them is a per-page decision.

- Touch targets: under a coarse pointer every interactive control reaches 44px where a touch lands, set once in the shell stylesheet (`applications/temporal-ui/src/lib/shell/cinder-overrides.css`, one `@media (pointer: coarse)` rule) and not per page. `applications/temporal-ui/tests/support/touch-targets.ts` measures it with `elementFromPoint` and runs for every route and state at 390x844 and 768x1024 touch; a run page gets it by using `defineVisualChecks` or `defineTouchTargetChecks` with its route id.
- Turned-off copy: one sentence everywhere a call is turned off for a connection, `Turned off for this connection. Whoever runs the host or the server decides whether it is enabled. This page cannot change it.`, with the call name as a monospace suffix, from `capabilityCopy.disabled` in `CapabilityReason` and every place that draws it. A page that holds one call back adds a consequence after it (`The run stays paused.`) and never writes its own turned-off sentence.
- Rhythm guard R7 and stacked tables: since Cinder's CSS-stacked Table writes `data-cinder-stack-title` into every `fit` table, R7 (an identifier title carries its kind) counts a table cell as a title only where its table's header is clipped to 1px, which is the stacked form. A table that fails to stack at 390 is caught by `table.stacked` in `first-paint.spec.ts`, which every route runs, so the narrowing leaves no hole.
- Pinned design reference: prototype version 30.1 (the run pages follow v29.3, which v30.1 carries unchanged; both are frozen under `documentation/temporal-ui/`), see the opening of this plan.

### Owner's reviewer's criteria for the run pages

The owner's reviewer (Agentic Engineering) approved v29.3 on these binary criteria. Each is an acceptance criterion of the workstream named in brackets below and needs a stubbed spec, which runs in `temporal-ui-stubbed` (desktop) and `temporal-ui-stubbed-phone`, unless it says it is measured another way. They are repeated under each workstream's acceptance list.

- [M3-E] Resume ships with Pause: `workflow.resume` has its own capability gate and the same steps pipeline as Pause; if Resume cannot be built in M3, Pause is not offered either.
- [M3-E] An unknown outcome stops the last step of Actions with a neutral "unknown" mark and no spinner, while the callout carries the meaning.
- [M3-B] A closed run's Now rail never offers `Change the version`.
- [M3-B] History kind badges (Child and the rest) are neutral; colour is for outcome only.
- [M3-A] Running badge text meets 4.5:1 contrast on its tint in light and dark, measured in a spec; Cinder renders the `info` Badge like neutral, so Running takes an accent tone, and the gap is recorded in `documentation/temporal-ui/cinder-changes.md`.
- [M3-A] At 390 the back link and the run label are visibly separate (separate lines or a clear separator) and never read as one string.
- [M3-B] Identifiers in headings and drawer values are monospace (the Now headline's activity name, the History drawer's workflow IDs); where Cinder takes only a string title, a Cinder gap is recorded.
- [M3-E] `Load later reset points` is a link or a button.
- [M3-E] On a closed run, Pause under "For open runs only" states only that reason.
- [M3-A, B, C, D, E] Loading shapes: the first block is within 2px of the loaded first block, and each section's height is within 3% of its loaded state, at 390, 768 and 1280, spec-measured on each page's own placeholder.

### M3-A: Run frame and shared run components

Files: `packages/components/src/components/run/**` (run frame, worker presence variants if needed, `closed-result`, `stack-trace`, `frontier`, `explanation-panel`), `packages/components/src/lib/run/**` (derivations ported from `run-analysis.ts`), `packages/components/test/run/**`, `applications/temporal-ui/src/routes/connections/[connectionId]/namespaces/[namespace]/workflows/[workflowId]/runs/[runId]/+layout.svelte`, `.../+layout.ts`, `applications/temporal-ui/tests/{stubbed,visual}/run-frame/**`.

Acceptance:

- Tabs Now, History, Failure, Messages, Payloads and Actions are nested routes, and navigating among them keeps the frame mounted (a Playwright test tags the frame element and finds the tag after navigation, using placeholders for tabs not yet merged).
- The frame has no Example Select; breadcrumbs link to Executions and the workflow chain through `host.links`.
- A unit test of `run-derivations` covers an open activity item, a closed item and the now marker (Frontier input), and the frontier svg has a text alternative and non-zero size at 390 and 1280.
- Version box data (deployment, build, pinned or auto-upgrade, override author) is derived from `workflow.describe` in a unit test with no prototype `version.override` state anywhere (residue guard).
- The Running badge's text meets 4.5:1 contrast against its tint in light and dark, measured in a stubbed spec from the rendered colours. It uses an accent tone because Cinder's `info` Badge renders like neutral (COR-2314), and `documentation/temporal-ui/cinder-changes.md` records the gap.
- At 390 the back link and the run label are on separate lines or have a clear separator: a stubbed spec asserts the two boxes do not share a line, or that a separator element sits between them, and never that they read as one string.
- The frame's loading placeholder holds the loaded frame's shape: its first block is within 2px of the loaded first block's top and height, at 390, 768 and 1280, spec-measured.

### M3-B: Run now and run history

Files: `packages/components/src/pages/run-now/**`, `packages/components/src/pages/run-history/**`, tests, `.../runs/[runId]/+page.svelte`, `.../runs/[runId]/history/**`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/{run-now,run-history}/**`.

Acceptance:

- Explain: six variants render their copy (pending observed, blocker unknown, partial history over limit, partial with gap, history and queue unavailable, workflow paused), one stubbed assertion each.
- Closed result renders completed, failed, timed out, canceled, terminated and continued-as-new, with `followRuns` links (six assertions). The stack trace renders standard and enhanced variants and the worker-rejection state; no poller shows the `WorkerPresence` copy.
- States from the prototype's `runStates`: open run following live, a history gap shown not hidden, a reset run naming and linking the new run, and unreadable payloads or commands saying why.
- History: event log and timeline lenses, family badges, outcome tint, selected event raw payload, related-run link, `?event=` selects and scrolls to `#event-detail`, and `closed` and `gap` connection states render distinct text with `gap` stopping following (stubbed).
- Live spec: an open seeded run shows `Following new events` and a new event appears within 15 s of a signal sent through the gateway; a closed seeded run shows its result.
- Open Nexus operation items on the Now page issue `attached-nexus.describe` with the operation id and render its state, with the request body asserted; a run with none issues zero such requests.
- Page-coded states (stubbed, one assertion each): the versioning rail shows deployment, build, pinned or auto-upgrade and who set an override from `workflow.describe`, without the `Worker version, example` label; the task-queue facts show `backlog unreported` when statistics are absent and `Unavailable: <code>` on error and never `0`; the Frontier lens draws the `now` marker for an open run and none for a closed run.
- Attached-activity actions are not drawn and not built; zero `attached-activity.*` requests.
- A closed run's Now rail never offers `Change the version` (stubbed assertion on a completed, a failed and a terminated run); an open run's rail offers it.
- History kind badges (Child and the rest) are neutral variants in every state; only the outcome tint carries colour (stubbed assertion on the rendered badge class for each kind).
- Identifiers in headings and drawer values are monospace: the Now headline's activity name and the History drawer's workflow IDs compute to the monospace font family. Where Cinder takes only a string title, the gap is recorded in `documentation/temporal-ui/cinder-changes.md`.
- Loading shapes for Now (open and closed) and History: first block within 2px of the loaded first block and each section's height within 3% of its loaded state at 390, 768 and 1280 (spec-measured); the History placeholder draws the loaded page's row count.
- Visual passes for Now and History with a 200-event stub.

### M3-C: Failure and payloads

Files: `packages/components/src/pages/run-failure/**`, `packages/components/src/pages/run-payloads/**`, tests, `.../runs/[runId]/failure/**`, `.../runs/[runId]/payloads/**`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/{run-failure,run-payloads}/**`.

Acceptance:

- Failure: a run that has not closed with a failure has no Failure tab and its address opens Now (row `failure-tab-not-offered`; prototype version 29.3 draws no not-failed EmptyState), the root cause Spotlight distinguishes retryable from non-retryable, chain labels for application, activity, child workflow, timeout, canceled and terminated, the body-not-recorded state and the unreadable-child-history state, and the stack collapsible shows its line count (one stubbed assertion each).
- Payloads: selecting a payload (`?payload=`) shows encoding, byte size and event link; an encrypted payload stays encoded until `Decode with codec` is pressed, after which `payload.decode` is sent exactly once (counted from intercepted requests); decode refusal and too-large-inline states render; a host without `payloads` shows kind `not-installed` for decode, not an error.
- `payload.download` is not drawn and not built (the payloads page draws only `Decode with codec`); zero requests.
- A unit test and grep assert no browser code imports a codec endpoint or credential.
- Loading shapes for Failure and Payloads: first block within 2px of the loaded first block and each section's height within 3% of its loaded state at 390, 768 and 1280 (spec-measured); the Payloads placeholder's row count follows the run.
- Design audit and visual checks pass.

### M3-D: Messages

Files: `packages/components/src/pages/run-messages/**`, tests, `.../runs/[runId]/messages/**`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/run-messages/**`.

Acceptance:

- The five form sources render distinct UI: project manifest, registered contract, worker metadata only, metadata rejected, nothing declared (five stubbed assertions).
- Typed argument validation shows the `The gateway checked this ... and sent nothing` copy with zero intercepted POSTs.
- Query, signal and update (Update ID required) each send the matching operation id. Update-with-start is not built (see Needs design) and sends nothing. The query state leaves no event note.
- A closed run refuses signals and updates but allows queries; no worker holds back queries and updates but records signals (stubbed).
- The progress pipeline renders preflight, dispatched, accepted and seen in history; receipt store outcomes none-found, accepted, prepared, conflict and not-configured each render; a rejected update shows that it leaves no event anywhere else.
- Live spec: send a signal to an open seeded run and observe it as an event in the history route (built by M3-B).
- Loading shapes for Messages: the placeholder follows the scenario (open, closed, no manifest, metadata source); first block within 2px of the loaded first block and each section's height within 3% of its loaded state at 390, 768 and 1280 (spec-measured).
- Design audit and visual checks pass.

### M3-E: Actions

Files: `packages/components/src/pages/run-actions/**`, tests, `.../runs/[runId]/actions/**`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/run-actions/**`.

Acceptance:

- Reset: reset points paged by 10, event lookup, `workflow.reset-plan` then `workflow.apply-reset-plan` with the plan digest (request bodies asserted), guaranteed and unknown consequences shown.
- Change version offers the four override types and shows `Waiting to observe` while the target build has no poller; the read-back comes from `workflow.describe`.
- The change-version warning `If the workflow code changed between builds without a patch, the next workflow task fails as nondeterministic.` renders for a move between builds, and reset consequences list kept events, activities and timers that run again, and whether the current run is terminated or left alone (stubbed, one assertion each).
- Cancel (`workflow.request-cancellation`), terminate and delete use `PlanReview` or the direct path per capability; closed runs disable version, cancel and terminate; open runs disable delete (stubbed).
- `Pause this run` sends `workflow.pause` and, once the run is paused, the same row is `Resume this run` and sends `workflow.resume`. Each has its own capability gate (`workflow.pause` and `workflow.resume` are checked separately, and each is held back with the shared turned-off sentence when the host turns it off, with `The run stays paused.` after the sentence for Resume) and the same steps pipeline (sent, accepted, seen in Describe), asserted from intercepted request bodies. Resume ships with Pause: if Resume cannot be built, Pause is not offered either. Change-priority is not drawn and not built, and zero requests are asserted.
- An unknown outcome stops the last step of the Pause, Resume and Change-version pipelines with a neutral `unknown` mark and no spinner, while the callout carries the meaning (stubbed assertion that no step has a busy indicator once the outcome is unknown).
- `Load later reset points` is a link or a button (a role assertion).
- On a closed run, Pause (and Resume) sit under `For open runs only` and state only that reason, with no capability sentence beside it.
- Loading shapes for Actions (open and closed): first block within 2px of the loaded first block and each section's height within 3% of its loaded state at 390, 768 and 1280 (spec-measured).
- A host requiring review removes the direct path; an expired plan, a plan rejected because the run changed, and an unsupported action shown disabled with its reason each render (stubbed).
- Both Export buttons call `history.export` and `history.export-diagnostic` and hand the viewer a file (a Playwright download event with non-empty content).
- An unknown outcome blocks retry and links to the command journal (built in M1).
- Live spec: terminate a scratch seeded workflow through plan review and `workflow.describe` reports Terminated.
- Design audit and visual checks pass.

Verification for M3:

- `mise exec node@22.23.2 -- node --version` prints `v22.23.2`
- `pnpm install --frozen-lockfile`
- `pnpm run build`
- `pnpm run typecheck`
- `pnpm lint`
- `pnpm format:check`
- `pnpm test:unit`
- `pnpm reference:check`
- `pnpm test:browser`
- `node tooling/check-ui-residue.ts && node tooling/check-ui-routes.ts && node tooling/check-ui-scope.ts && node tooling/check-ui-operation-ids.ts && node tooling/check-single-svelte.ts && node tooling/check-cinder-overrides.ts`
- `node tooling/check-design-audit.ts --routes run-now,run-history,run-failure,run-messages,run-payloads,run-actions`
- `node tooling/snapshot-prototype-routes.ts --check` and `pnpm run check:ui`
- the recorded design review at `documentation/temporal-ui/evidence/m3/design-review.md`, checked by `node tooling/check-design-review.ts --routes <this milestone's routes>` (no `departure` outside `packages/components/accepted-departures.json`)

## M4: Platform and administration

Routes: `schedules` (list and detail), `task-queue`, `workers` (list and detail), `deployments` (list and detail), `batches` (list and detail), `namespace-settings`, `domain-view`. After M4 every shipping route exists, and the full link audit becomes possible (it is asserted in M5).

Dependencies: all four workstreams parallel.

### Shared M4 criteria

Agentic Engineering's cold review of v30.1 (2026-11-26) approved M4 to build on these binary criteria. Each has a stubbed spec in `temporal-ui-stubbed` (desktop) and `temporal-ui-stubbed-phone`, unless it says it is measured another way. Criteria that name one page are repeated in that page's workstream below; the ones here span pages and bind every M4 workstream.

- Stacked-row edge guard: the stacked-row edge guard (the check that a stacked row's text and its heading sit on the same edge, at the same inset) runs on every M4 page that has a list or a fact stack, at 390 and at 1280. It covers schedule detail's Recent runs (measured in the review at 310 against a heading at 294, and 32 against 16) and the batch page's fact rows (measured at 306), and a page whose rows sit off the heading's edge fails the guard.
- Identifier page titles: a page whose title is an identifier sets the title in monospace: the task queue name, the deployment name, and schedule and batch ids. The row-header guard (`tooling/check-ui-row-headers.ts` and its spec) is extended from table row headers to page titles, and fails on a title that is an identifier and is not monospace.
- Frame-exact placeholders: on every M4 page the loading placeholder's header, status line and rail match their loaded positions exactly. Where a content height depends on the read (a task queue with or without pollers, a never-run schedule), the height may differ and the spec names that case. Everything else holds to the first block within 2px and each section within 3%, measured at 390, 768, 900, 1101 and 1280 (900 is where the shell's sidebar takes the column's width and 1101 where a rail does, so a table is stacked at both, and the placeholders ask the width of their own column, not the screen's), and the spec asserts those tolerances and names each exception.
- Touch hit area for the NumberInput stepper and the calendar button: under a coarse pointer each has a 44px hit area through the shared touch rule (`@media (pointer: coarse)` in the shell's set), measured where a touch lands by `applications/temporal-ui/tests/support/touch-targets.ts` at 390 and 768. The gap is recorded in `documentation/temporal-ui/cinder-changes.md` under "Gaps found" with the Cinder file and line, for the coordinator to file in COR.
- Dark and 768 captures: before the M4 design review is written, the dark and the 768 captures of schedule detail, the batch page, the task queue and the deployment page are each read as images, and `evidence/m4/design-review.md` states that they were.
- No direct path on a plan-required host: on a host that requires a plan, no review on any M4 page offers a direct path ("Run it directly"). The plan-review departure `plan-review-no-direct-try-on-plan-only-host` is the design row, and a stubbed spec on a plan-required host asserts it for Trigger, Pause and Resume (see M4-A).
- Scope accepted on 2026-11-26: `schedule.patch` for Trigger, Pause and Resume on plan-required hosts; the backfill inputs (window and overlap policy) with `schedule.matching-times` for the estimate; `batch.start` with Cancel and Signal and a required reason; and `batch.describe`, `worker.describe` and `workflow.search` for closed orders. Each is an acceptance criterion of the workstream that builds it, below, with a request-body assertion; `tooling/check-ui-scope.ts` and `check-ui-operation-ids.ts` stay green with these in the drawn commands.

### M4-A: Schedules and batches

Files: `packages/components/src/pages/{schedules,batches}/**`, tests, `applications/temporal-ui/src/routes/connections/[connectionId]/namespaces/[namespace]/schedules/+page.svelte` and `schedules/[scheduleId]/+page.svelte`, `.../batches/+page.svelte` and `batches/[jobId]/+page.svelte`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/{schedules,batches}/**`.

Acceptance:

- Schedules: `Next three` comes from `schedule.matching-times`; `Trigger now`, `Pause` and `Resume` send `schedule.patch`; `Review backfill` and `Review deletion` go through `PlanReview` (request-body assertions); the stale conflict token state, the backfill plan with estimated times and the still-applying state, failing, paused and capability-held-back states, and a server that does or does not advertise Schedules (stubbed). `New schedule`, `schedule.create` and `schedule.update` are not built (no designed form); no such control and zero requests.
- Live spec: a scratch schedule created through the fixture package is listed, triggered, deleted through plan review, and `schedule.list` no longer contains it.
- Batches: the start form is inline with the query-too-large state (`Review it live instead`), the frozen-query-selecting-none state and the live-query warning; stop acknowledged but not effective; repeated write refused until reconciled with working inspect and reconcile buttons; progress Meter; failed count badge; selection arriving from Executions via the URL carries into the form and the `batch.start` plan request (stubbed).
- Executions' docked batch link (v30.1): the "Start a batch on N" link on Executions carries the selection and where it came from, `from=executions` and `count=N`, in its `href` (a stubbed Executions spec asserts the `href` for a selection of three), and following it lands on the batch start form open and filled with that selection (a stubbed Batches spec asserts the form is open, says the selection came from Executions with the count, and sends the same ids in the `batch.start` plan request). The kit builds the link as the prototype does (`pages/executions.svelte` in v30.1): the prototype's own router also puts `review=batch-start` in it, which the kit has no use for, because `from=executions` alone opens the form on the prototype's batches page too (`linked === 'batch-start' || from === 'executions'`), and the kit's opens it for a selection or for `from=executions`.
- `/batches/[jobId]` reads `batch.describe` for that id; the list route renders the list.
- Batches' Add filter reuses `packages/components/src/pages/executions/components/add-filter.svelte` with the same markup and behaviour (design row R21 of the Executions control area; owner decision of 2026-11-27 deferring it here). A test on the Batches page asserts that the Add filter panel is that component's, and its behaviour specs match the Executions ones.
- On a plan-required host, no review offers a direct path ("Run it directly"). A stubbed spec on a plan-required host covers Trigger, Pause and Resume, each sending `schedule.patch` only through a plan review, with no direct-try control in the review (design departure `plan-review-no-direct-try-on-plan-only-host`).
- Backfill takes its inputs, the window and the overlap policy, and the estimate of the times it will start comes from `schedule.matching-times` for that window (request bodies asserted).
- Batches: `batch.start` offers Cancel and Signal, and a reason is required: the Reason field shows the text "Required" and sets `aria-required`, and the start sends nothing until a reason is entered (stubbed). `batch.describe` serves the detail route.
- The schedule header's delete control reads "Review deletion", the run pages' convention.
- Schedule detail says the next run once, in one date format (a spec counts the occurrences of the next run's text and asserts one format).
- Recent run ids on schedule detail are links to the run (each `href` is the run's route).
- The batch page's query breaks only at spaces, never mid-token (a spec measures the wrapped lines of a long query at 390), and the batch form's "Runs matching" query is set in monospace.
- The batch page's "Write receipt" sits under the facts, or the rail has a heading that says what it holds (a spec asserts one of the two).
- Page titles: the schedule id and the batch id titles are monospace (the shared identifier-title guard).
- The stacked-row edge guard covers schedule detail's Recent runs and the batch page's fact rows at 390 and 1280 (shared M4 criteria).
- Placeholders are frame-exact (shared M4 criteria), and a never-run schedule is the named exception for its content height.
- The schedule NumberInput stepper and the calendar button have a 44px coarse-pointer hit area (shared M4 criteria).
- Before the design review is written, the dark and 768 captures of schedule detail and the batch page are read.
- Design audit and visual checks pass for both ids.

### M4-B: Task queues and workers

Files: `packages/components/src/pages/{task-queue,workers}/**` (including `components/` for diagnosis, telemetry and fleet scaling), tests, `.../task-queues/[taskQueue]/[taskType]/+page.svelte`, `.../workers/+page.svelte`, `.../workers/[workerInstanceKey]/+page.svelte`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/{task-queue,workers}/**`.

Acceptance:

- The page honors both `taskQueue` and `taskType` and passes both to `task-queue.section` and `task-queue.diagnose` (request bodies).
- Unreported statistics render `Not reported by the server` and never `0` (stubbed with absent fields).
- Diagnosis: snapshot and two-sample modes with the interval bounded to 100 to 10,000 ms (an out-of-range value sends nothing), ten finding codes each rendering a title with its sample and section citation. The eight prototype scenarios are reproduced as stubbed responses.
- Telemetry: not installed, no observation, outside the window (`INVALID_RESPONSE`), forbidden and unavailable, with the window limited to 60 s before sending.
- Fleet scaling: not installed, forbidden, host unavailable, invalid, expired or changed plan, `UNKNOWN_OUTCOME` after dispatch, replica bound 0 to 10,000, five-minute plan lifetime and the v30.1 apply note `Changes your worker fleet, outside Temporal.` (stubbed; v29.3 worded it `changes infrastructure outside Temporal`, see deferred-decisions.md). `task-queue.change-configuration` is not built (not drawn).
- Workers: heartbeat-stopped rows sort first and show `Not reported`; the detail route reads `worker.describe` for `workerInstanceKey`; a server without the worker registry shows its state. `worker.update-configuration` is not built (not drawn).
- Live spec: the seeded queue shows pollers from the seeded worker, and after the worker is stopped the diagnosis shows zero pollers.
- Page titles: the task queue name title is monospace (the shared identifier-title guard), and the stacked-row edge guard covers the page's list and fact stacks at 390 and 1280.
- Placeholders are frame-exact (shared M4 criteria); a task queue with pollers and one without are the named exceptions for the content height.
- `worker.describe` serves the worker detail route for `workerInstanceKey`, as above.
- Before the design review is written, the dark and 768 captures of the task queue are read.
- Design audit and visual checks pass for both ids.

### M4-C: Deployments

Files: `packages/components/src/pages/deployments/**`, tests, `.../deployments/+page.svelte`, `.../deployments/[deploymentName]/versions/[buildId]/+page.svelte`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/deployments/**`.

Acceptance:

- The deployment name comes from `deploymentName` and the stepper position derives from `deployment.describe-version` states.
- Set ramp sends `deployment.set-ramping` with the Slider value 0 to 100 in steps of 5 (request body asserted). `Review deleting the deployment` and `Review deleting <build>` go through `PlanReview` (`deployment.delete`, `deployment.delete-version`). Promote (`deployment.set-current`), `deployment.create`, `deployment.create-version`, `deployment.set-manager` and `deployment.update-version-metadata` are not drawn and not built; zero requests.
- Draining versions are not deletable and show the pinned-run count with a link to Executions filtered by `TemporalWorkerDeploymentVersion = '<name>:<build>' AND ExecutionStatus = 'Running'` (the executions route exists after M2, so the link resolves with HTTP 200 and the filter in its query).
- Stale conflict token note, another-identity-managing note, the Visibility-lagging pinned count note and capability held-back states (stubbed).
- Router tests: `/deployments/versions` returns 404, `/deployments/versions/versions/b1` renders the detail for a deployment named `versions`.
- No selection tint at rest: the deployment page's version rows carry no selection tint until someone chooses a row, and the tint appears only on a row that was chosen; the Current version is told apart by its badge alone (a spec reads the rows' computed background at rest and after a choice).
- Page titles: the deployment name title is monospace (the shared identifier-title guard), and the stacked-row edge guard covers the page's list and fact stacks at 390 and 1280.
- Placeholders are frame-exact (shared M4 criteria).
- A version that cannot be deleted yet says why in a callout (row `version-cannot-be-deleted-yet`).
- Before the design review is written, the dark and 768 captures of the deployment page are read.
- Design audit and visual checks pass.

### M4-D: Namespace settings and domain view

Files: `packages/components/src/pages/{namespace-settings,domain-view}/**`, tests, `.../settings/+page.svelte`, `.../workflow-types/[workflowType]/+page.svelte`, `applications/temporal-ui/tests/{stubbed,live,visual,design-audit,fixtures}/{namespace-settings,domain-view}/**`.

Acceptance:

- The retention Select and archival Toggle send `namespace.update` through the capability gate; removing a search attribute goes through `PlanReview`; system attributes show `Built in` with no remove; an unknown type shows the warning badge; a change that needs an operator grant renders that state. `namespace.add-search-attributes` is not built (no drawn control); zero requests.
- Workflow rules: list and describe render; delete via plan (`workflow-rule.delete`); the manual-trigger rejection copy appears only as the state the prototype draws and `workflow-rule.trigger` is never sent (no drawn control); the `When` cell is rendered from `workflow-rule.describe`, not literal text. `workflow-rule.create` is not built (not drawn).
- Domain view reads `workflowType` from its prop (a test renders two types), lists waiting and decided items from `workflow.search` plus `workflow.query`, and Approve and Reject send the signal or update the registered contract names (request bodies asserted); `a decision another person made first` and `no registered contract` states render; the approval list updates from `workflow-stream.poll` without reload (stubbed stream).
- `workflow.search` serves the closed orders of the domain view's decided list as well as the waiting list (request bodies asserted for both queries).
- The stacked-row edge guard covers the page's list and fact stacks at 390 and 1280, and placeholders are frame-exact (shared M4 criteria).
- Design audit and visual checks pass.

Verification for M4:

- `mise exec node@22.23.2 -- node --version` prints `v22.23.2`
- `pnpm install --frozen-lockfile`
- `pnpm run build`
- `pnpm run typecheck`
- `pnpm lint`
- `pnpm format:check`
- `pnpm test:unit`
- `pnpm reference:check`
- `pnpm test:browser`
- `node tooling/check-ui-residue.ts && node tooling/check-ui-routes.ts && node tooling/check-ui-scope.ts && node tooling/check-ui-operation-ids.ts && node tooling/check-single-svelte.ts && node tooling/check-cinder-overrides.ts`
- `node tooling/check-design-audit.ts --routes schedules,task-queue,workers,deployments,batches,namespace-settings,domain-view`
- the recorded design review at `documentation/temporal-ui/evidence/m4/design-review.md`, checked by `node tooling/check-design-review.ts --routes <this milestone's routes>` (no `departure` outside `packages/components/accepted-departures.json`)

## M5: Launch, authentication, packaging and final audit

Routes: all. Dependencies: B first (the launcher consumes nothing from the others), then A and C in parallel, then D.

### M5-A: Authentication and readiness in the app

Files: `applications/temporal-ui/src/routes/auth/sso/+server.ts`, `applications/temporal-ui/src/routes/auth/sso/callback/+server.ts`, `applications/temporal-ui/src/routes/healthz/+server.ts`, `applications/temporal-ui/src/lib/server/oidc/**`, and the named edits to frozen M0-C files `applications/temporal-ui/src/lib/server/session.ts` (session establishment from the callback), `applications/temporal-ui/src/lib/server/operator-factory.ts` (per-call bearer from the session's access token) and the `authenticate` function in `applications/temporal-ui/src/lib/server/**` (requires a session when an OIDC file is configured). No `applications/temporal-ui/package.json` or `pnpm-lock.yaml` edit: M0-E declared `openid-client`. `applications/temporal-ui/test/oidc/**`, `applications/temporal-ui/tests/live/auth/**`, and `fixtures/temporal/oidc-authentication.ts` (adjusted so the existing `pnpm test:oidc` drives the new UI through `--ui` instead of the Go UI).

Acceptance:

- A unit test loads an OIDC file the way the Go code does: rejects a missing, non-regular or oversized (over 64 KiB) file, a provider URL that is not `https` (or loopback `http` for a loopback `http` provider), URLs with credentials or a fragment, a missing client ID, and a callback that is not `http://127.0.0.1:<port>/auth/sso/callback`; prepends `openid` when absent.
- A live test using `fixtures/oidc`'s provider: an unauthenticated gateway call returns `UNAUTHENTICATED`, `/auth/sso` redirects to the provider with `state` and a PKCE challenge, the callback with a wrong `state` returns 400 and establishes no session, and the callback with the right `state` establishes a session after which a gateway call succeeds and carries the access token as the bearer (observed at a recording upstream).
- `/healthz` returns 503 before the registry answers `server.health` and 200 after (tested with an injected health function).
- `pnpm test:oidc` exits 0 against the new UI.
- If the app adds a Content Security Policy (or any security header set that carries one), it allows COR-2771's scoped inline `<style>` element, which Cinder renders for a `Table` with a custom `stackBelow` (`style-src 'unsafe-inline'`, or SvelteKit's nonce mode with the nonce on that element). A test loads a page that renders a `Table` with a custom `stackBelow` under the shipped headers and asserts that the stacked layout applies at a width under the breakpoint and that the browser reports no Content Security Policy violation. Today the Temporal UI sends no Content Security Policy, so this criterion has nothing to check until one is added, and the change that adds one carries the test.

### M5-B: CLI launch integration

Files: `packages/temporal-cli/src/ui-launcher.ts`, `packages/temporal-cli/src/operator-host.ts` (child configuration clone, `launchUi`, and the ready-line condition), `packages/temporal-cli/src/operator-cli.ts`, `packages/temporal-cli/src/operator-flags.ts`, `packages/temporal-cli/src/operator-catalog.ts` (the `temporal ui` entry only), `packages/temporal-cli/src/operator-discovery.ts`, `packages/temporal-cli/test/ui-launcher.contract.test.ts`, `packages/temporal-cli/package.json` (a `prepack` script copying `../../applications/temporal-ui/build` into `packages/temporal-cli/ui/` and adding `ui` to `files`), `tooling/test-installed-temporal-server.ts` (extended to assert `uiUrl` answers), `documentation/operator-reference.md` (generated), `documentation/cli-migration.json` if the reference tooling requires it. `packages/temporal-web/src/server-configuration.ts` is not edited. `cli/**` is not changed: `cli/server-ui.go` stays compiled and is still used when someone runs the native binary directly with `--ui-port`, so the statement that the app replaces the Go `ui-server` holds only through the TypeScript CLI, and this is repeated in the final report. Deleting the Go UI is a follow-up for the user to decide.

Acceptance:

- With `--ui`, `prepareTemporalServer` still receives the non-zero UI port, and the configuration written to the native child's stdin has `uiPort` 0 and no `uiOIDCConfig` or `uiCodecEndpoint` (a contract test on the spawned configuration, including a run with `--ui-oidc-config` and `--ui-codec-endpoint` that must not throw). A plain `--ui` run, with no codec and no MCP, still rewrites the ready line, which contains `uiUrl`, and `GET <uiUrl>/connections` returns 200 and `GET <uiUrl>/healthz` returns 200 (an installed-server test).
- The accompanying codec's `allowedOrigins` equal `http://127.0.0.1:<uiPort>`, the new UI origin (contract test), and the OIDC file and codec endpoint reach the launcher (contract test).
- `temporal ui --address <host:port> --namespace <name>` against a running seeded server prints a ready line with `uiUrl`, serves the app, and exposes that connection and namespace through the shell switchers (live test); `temporal ui --help` documents every flag.
- Interrupting the CLI stops the UI process: the contract test observes the child's `exit` event (not a port poll).
- A launch with a missing built entry fails with a message naming `TEMPORAL_UI_ENTRY` and the expected path.
- If the CLI's `--ui` server adds a Content Security Policy or other security headers in front of the app, those headers meet the same M5-A criterion: they allow COR-2771's scoped inline `<style>` element for a custom `stackBelow` `Table`, checked by a test that loads a page with a custom `stackBelow` table through `uiUrl` under the headers `--ui` ships. Today `--ui` adds none.
- `pnpm reference:check` exits 0 and `pnpm test:installed-server` exits 0.

### M5-C: Design audit, full link audit and packaging

Files: `applications/temporal-ui/tests/stubbed/audit/**`, `applications/temporal-ui/tests/live/audit/**`, `applications/temporal-ui/tests/visual/audit/**`, `packages/components/README.md`, `packages/components/test/packaging/**`, `tooling/packed-consumers.ts`.

Acceptance:

- A generated-route unit test asserts every shipping id except `root` is built (no `data-route-status="unbuilt"` route remains) and `check-ui-routes` exits 0.
- A live crawl of the seeded namespace follows every in-app link from every route fixture and asserts HTTP 200 with the target page's heading, no placeholder, and no console error.
- `node tooling/check-design-audit.ts --routes all` exits 0: every prototype `states` string of all 25 route ids is mapped to an existing test title.
- The visual project passes for every real route at 390x844 and 1280x800 in light and dark.
- `pnpm pack:local` exits 0 and `node tooling/packed-consumers.ts` installs the packed `@temporal-toolkit/components` into a clean consumer, imports `ExecutionsPage` and builds it, and the build output contains one Svelte version.
- The whole-prototype drift audit: `node tooling/check-design-review.ts --routes all` exits 0 against a recorded `documentation/temporal-ui/evidence/m5/design-review.md` covering every design row of all 25 route ids, with no `departure` outside `packages/components/accepted-departures.json`.
- The final report lists the `design` route as not shipped, the added list routes, the read-only detail views, and that `cli/server-ui.go` still serves the native binary run directly.

### M5-D: Cinder pin

Files: `pnpm-workspace.yaml` (the Cinder catalog entry only), `pnpm-lock.yaml`, `applications/temporal-ui/vite.config.ts` (the `noExternal` list only), `applications/temporal-ui/package.json` and `packages/components/package.json` scripts (removing the generated-files step only), `tooling/ensure-cinder-generated.ts` (deleted), `documentation/temporal-ui/cinder-changes.md`.

Precondition (external, not buildable here): a Cinder release that contains every Cinder change recorded in `cinder-changes.md`. If none was needed, any published version at or above the version built against. The workstream checks `npm view @lostgradient/cinder version`. If no suitable version is published, it stops and reports; it never publishes Cinder.

Acceptance:

- The catalog entry equals the exact published version string and `grep -rn "link:" pnpm-workspace.yaml packages/components/package.json applications/temporal-ui/package.json` exits 1.
- `pnpm install --frozen-lockfile` exits 0 in a fresh clone of the branch that has no corvidae checkout reachable (a scratch directory, with `HOME` pointing elsewhere).
- `pnpm run build`, `pnpm run typecheck`, `node tooling/check-single-svelte.ts` and `pnpm test:browser` exit 0 against the published package.
- No script calls Bun or `ensure-cinder-generated`, and the published package satisfies the kit's `@lostgradient/cinder` peer range.
- `grep -rn "link:/Users" pnpm-workspace.yaml pnpm-lock.yaml tooling` exits 1, `grep -rn "/Users/stevekinney" tooling` exits 1 (the hardcoded `defaultCinderDirectory` is deleted with `tooling/ensure-cinder-generated.ts`), and the root `cinder:prepare` script is removed.

Verification for M5:

- `mise exec node@22.23.2 -- node --version` prints `v22.23.2`
- `pnpm install --frozen-lockfile`
- `pnpm run verify`
- `pnpm test:installed-server`
- `pnpm test:oidc`
- `pnpm pack:local`
- `env -u NO_COLOR -u FORCE_COLOR playwright test --config tooling/playwright.temporal-ui.config.ts`

## Needs design before build

These commands are named in prototype route notes or by earlier research, but either no labelled control in the 26 pages triggers them or the control's required inputs are not drawn (the scope rule under "Data access per page"). They are not built, no kit page or app route issues them, and `tooling/check-ui-operation-ids.ts` fails if source references one. `packages/components/excluded-commands.json` is the machine copy, `packages/components/drawn-commands.json` carries the prototype evidence, and `tooling/check-ui-scope.ts` keeps all three in step.

- `namespace.register`: the `Register namespace` button has no form.
- `nexus-endpoint.create` and `nexus-endpoint.update`: the `New endpoint` button and the stale-version state have no create or edit form.
- `cluster.connect`: the `Connect cluster` button has no form.
- `schedule.create` and `schedule.update`: the `New schedule` button and the stale-token state have no create or edit form.
- `workflow.signal-with-start` and `workflow.update-with-start`: listed in notes, no control.
- `workflow.change-priority`: no control. (`workflow.resume` is drawn, as the Pause row once a run is paused, and is built in M3-E; Pause is not offered without it.)
- `attached-activity.pause`, `attached-activity.resume`, `attached-activity.reset` and `attached-activity.update-options`: no control on the run pages.
- `standalone-activity.pause`, `standalone-activity.resume` and `standalone-activity.update-options`: only cancel, terminate, reset and delete are drawn.
- `task-queue.change-configuration` and `worker.update-configuration`: no control; the workers page draws none.
- `deployment.create`, `deployment.create-version`, `deployment.set-current` (Promote), `deployment.set-manager` and `deployment.update-version-metadata`: only set ramp and the two delete reviews are drawn.
- `namespace.add-search-attributes` and `workflow-rule.create`: no add form; `workflow-rule.trigger` has only a rejection state and no control.
- `payload.download` and `archival.workflow-search`: no control or tab.
- Root signed-out state and a hosted sign-in flow: not applicable under local trust, to be designed if the kit is ever hosted.
- Deployment-level URL `/deployments/[deploymentName]` with no version, and URLs for each list view (this plan derives list routes, which design should confirm).
- A product page for the prototype's `design` route, if an About page is wanted.

The four buttons the prototype renders without the inputs their operation needs (`Register namespace`, `New endpoint`, `Connect cluster`, `New schedule`) are omitted from the product, because building them would mean inventing a form. This applies the same scope rule as the built bare buttons (a labelled control plus drawn or context-supplied inputs), reads the user's rule ("commands not drawn are not built") as covering controls whose required inputs are not drawn, and is reported for confirmation.

## Cinder gaps

- No per-component subpath exports in the local source package, so the root barrel drags in codemirror, shiki and the markdown pipeline (about 56 s cold dev SSR, about 25 s builds). The published package has subpaths.
- Cinder resolves its own Svelte 5.57.1 (with `@lucide/svelte` on 5.57.0 and 5.57.1) while the toolkit catalog pins 5.58.0. The version skew is why dedupe and the alias are mandatory here, and Cinder should align its pin.
- `@lostgradient/markdown` is TypeScript source with `.js` specifiers, and Kit dev SSR externalizes it and Node fails to load it. `ssr.noExternal` must list it.
- Generated, gitignored outputs (`tokens-base.css`, `token-utilities.css`, the token registry, `.metadata`, `.types`) must exist before Vite starts, `.types` was stale on disk, and generating them needs Bun. A documented prepare script or committed outputs for source consumers is needed.
- Three prototype overrides patch Cinder internals and belong upstream: the icon-only `.cinder-copy-button` face, the `.cinder-payload-inspector__title` row layout, and `.cinder-description-list__row[data-cinder-linked] dd` no-wrap.
- Candidate upstream components the prototype built locally: Address (`CopyableValue` cannot take break hints), FitTable (`DataTable` cannot pass `fit`), and a status badge word-to-tone map.
- `PayloadInspector` draws empty values as a bare line, forcing a placeholder card for pending results.
- CSS layers: unlayered app CSS beats every Cinder layer, so consumers must layer their overrides; Cinder should document the layer order and export it.
- Whether the root barrel loads `utilities.css` is unverified. `./utilities.css` is a separate export and may need an explicit import.
- The `link:` path is machine-local and absolute. CI and other contributors need the corvidae checkout until the M5 pin.
- Behavior on Node 22.23.2 (the repository pin) was not tested by the spikes, which ran on Node 26.6.0. M0-B tests it.

## Risks

- Cold start. Dev SSR through the Cinder root barrel takes about a minute on first request. Mitigation: explicit waits in M0-B, preview builds for browser tests, and the M5 pin and later subpath imports.
- The committed `link:` path is absolute and machine-local, so the branch does not install elsewhere until M5-D. Mitigation: the single catalog entry, and the M5-D fresh-clone criterion.
- The catalog `link:` form is untested under pnpm 12.21.0. M0-B tests it and has a defined fallback.
- Vitest and its browser provider are new to the repository. Mitigation: pinned versions chosen by M0-E with a Svelte 5.58.0 compatibility check, and both Vitest projects run by the existing `test:unit` script name.
- Kit-local resources duplicate what `temporal-svelte` may later provide. They are isolated under `packages/components/src/resources` and per-page `resources/` folders so promotion is a move, not a rewrite.
- The gateway host is app-owned. A long-lived multi-connection operator host is a candidate to promote into `temporal-web/server`. The local-trust `authorize` is wide on purpose: it must not leave `applications/temporal-ui/src/lib/server/authorization.ts` without a hosted-mode design (see Needs design).
- Authorization defaults and data directories (receipts, views, artifacts, codec) are decisions made in this plan, not by the user, and are reported.
- The UI process is a second Node process beside the native server. Packaging `applications/temporal-ui/build` inside the CLI tarball grows the package and is an assumption to confirm.
- Reimplementing OIDC and `/healthz` loses the Go UI's tested behavior. Mitigation: the M5-A criteria mirror `webUIAuthentication` rule for rule and the existing `test:oidc` fixture provider is reused.
- Prototype pages are Bun-built and use sample state in many places. Porting must derive state from gateway output, enforced by the residue guard and the per-route design audit, not by review alone.
- Workflow identifiers with `/` in a path segment may not survive SvelteKit routing. Tested in M0-D before any page depends on it.
- A merge conflict risk exists on `packages/temporal-cli/src/operator-host.ts`, `operator-flags.ts` and `packages/temporal-web/src/server/local-operator-host.ts`, which had uncommitted edits in the primary checkout when research began. This worktree starts from a clean commit; M5-B rebases onto the then-current default branch first and reads `git diff` before editing.
- The run's Now page showed about five seconds of placeholder on the dev server. Measured on the real run (`m3-slice-demo`, Chromium, 1280px, three loads each, a script in the session scratchpad), the page's own reads are not the cause: `namespace.list`, `workflow.describe` and `history.page` go out together, `workflow.explain` follows `describe` (it needs the description) and `history.follow` follows `explain`, and the whole chain finishes in 20 to 90ms. The body replaces the placeholder 170 to 390ms after navigation on a preview build, and 1.8 to 2.4s on the dev server, where the time is before the first gateway call: the application's modules are served and compiled one request at a time, through Cinder's root barrel, and hydration waits for them (1.8 to 2.2s to the hydrated mark, then the reads). A first request after the dev server has been idle takes longer (the minute noted above on a cold start). The five seconds the coordinator saw was not reproduced (the longest load measured was 2.4s, on a dev server that had been running), so the dev-only conclusion rests on the comparison between preview and dev, and on the page's own reads taking 20 to 90ms, not on a reproduction of the delay. It is dev-only, and the page needs no change: reads are already parallel where they can be, and the frame and the loading shape render before any data. The subpath imports in M5 are the fix for the dev wait.
- Link audits are only meaningful per milestone: forward links render placeholders until their milestone lands, and the full crawl is deferred to M5-C on purpose.

## M3 vertical slice: what was built first

All six run pages are built and closed under M3: Now, History, Failure, Messages, Payloads and Actions, each a page in `packages/components/src/pages/run-*` mounted by the `runs/[runId]/<tab>/+page.svelte` route of the application. The slice came first. The run frame (`packages/components/src/components/run/run-frame.svelte`, mounted by the `runs/[runId]/+layout.svelte` route) reads the run once (`workflow.describe`, then `workflow.explain` for an open run), derives open, open with no worker or closed in `lib/run/run-state.ts`, and gives every page that state through context, so the header badge, the tabs and the rail cannot disagree. The Failure tab is offered only to a run that closed with a failure, and its address opens Now for any other run. Each page reads the run with `getRunContext()` and shows its own failure and loading states, and its placeholder is the loaded markup held inert and hidden, so the first block holds the loaded first block's place (2px) and each section its height (3%) at 390, 768 and 1280, spec-measured per page. `unbuilt-route.svelte` is no longer mounted by a run tab; the frame test asserts that a page that is not built names itself in a sentence.

What the pages hold:

- Now: the explain variants, the closed result for every ending with `followRuns`, the stack trace (standard, enhanced, worker rejection), the Frontier chart with its `now` marker, the versioning rail (never offering `Change the version` on a closed run), the task-queue facts (`backlog unreported`, never zero) and the pending Nexus operation read.
- History: the event log and timeline lenses, neutral kind badges with the outcome tint, `?event=` that reads on until it finds the event, a followed run that says when it closed or failed, and the gap and closed connection states.
- Failure: the root cause Spotlight (retryable or not), the chain labelled by kind, the body-not-recorded and unreadable-child states, and the stack collapsible with its line count.
- Payloads: the payloads found in the History, `?payload=`, Decode with codec (`payload.decode` sent once, refusal, too large, `not-installed`) and no download control. A signal says its kind once, in its title, and an encoded payload's stored bytes carry a label.
- Messages: query, signal and update with typed or raw arguments from four sources of handlers (the project manifest, worker metadata, metadata rejected, nothing declared; the plan's fifth, the registered contract, is the project manifest, recorded as a departure), the four-step progress pipeline, update receipts and the unknown-outcome states. Update-with-start is not built.
- Actions: Reset (points paged by ten, lookup, plan then apply with the digest), Change version (four overrides, `Waiting to observe`, read-back from Describe), Pause and Resume with their own capability gates, Cancel, Terminate and Delete through `PlanReview`, both Exports, and an unknown outcome that stops on a neutral mark with no spinner and links the command journal. Change priority, attached-activity actions and `payload.download` are not built.

Each of the owner's reviewer's criteria is held by a stubbed spec. The design review is at `documentation/temporal-ui/evidence/m3/design-review.md`, and the deferred decisions and Cinder gaps are recorded in `documentation/temporal-ui/deferred-decisions.md` and `documentation/temporal-ui/cinder-changes.md`.

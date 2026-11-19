# Compatibility

The checked-in [toolchain manifest](../tooling/toolchain.json) pins versions and CLI archive checksums. [API coverage](api-coverage.json) records the disposition of each pinned service RPC. [Protobuf coverage](protobuf-coverage.json) records the API shape fingerprint, history variants, and fields that directly contain a Payload, Payloads, or external payload details. A nested failure or history event can reach a payload through these fields. Search Attribute values are indexed data with separate semantics.

| Component | Pin | Source |
| --- | --- | --- |
| Node.js | 22.23.2 | [Node 22 release line](https://nodejs.org/en/blog/release/v22.23.2) |
| pnpm | 12.21.0 | [Installation](https://pnpm.io/installation), [CI](https://pnpm.io/continuous-integration), [catalogs](https://pnpm.io/catalogs), [workspaces](https://pnpm.io/workspaces) |
| TypeScript | 6.0.3 | [TypeScript release](https://github.com/microsoft/TypeScript/releases/tag/v6.0.3) |
| Svelte | 5.58.0, consumer peer `~5.58.0` | [Svelte release](https://github.com/sveltejs/svelte/releases/tag/svelte%405.58.0), [runes](https://svelte.dev/docs/svelte/what-are-runes), [attachments](https://svelte.dev/docs/svelte/svelte-attachments) |
| SvelteKit | 3.4.0, optional consumer peer `~3.4.0` | [Kit release](https://github.com/sveltejs/kit/releases/tag/%40sveltejs%2Fkit%403.4.0), [packaging](https://svelte.dev/docs/kit/packaging), [server-only modules](https://svelte.dev/docs/kit/server-only-modules) |
| Temporal TypeScript SDK and protobuf package | 1.26.0 | [SDK release](https://github.com/temporalio/sdk-typescript/releases/tag/v1.26.0), [SDK protobufs](https://github.com/temporalio/sdk-core/tree/c675c32469af707e1c979a7b808c70b4a0608b82/crates/protos/protos/api_upstream/temporal/api) |
| Temporal CLI, embedded Server, and CLI Go API | 1.10.0, 1.32.2, 1.63.5 | [CLI release](https://github.com/temporalio/cli/releases/tag/v1.10.0), [CLI module pins](https://github.com/temporalio/cli/blob/v1.10.0/go.mod), [Server release](https://github.com/temporalio/temporal/releases/tag/v1.32.2) |
| Playwright and Chromium | 1.65.1 and 159.0.815.4.6 (revision 1255) | [Playwright browser manifest](https://github.com/microsoft/playwright/blob/v1.65.1/packages/playwright-core/browsers.json) |

## Feature prerequisites

SDK definitions describe the wire surface. Runtime availability depends on the server release, cluster configuration, namespace configuration, and principal. An inventory disposition records the intended exposure. Passing implementation coverage is tracked separately.

| Capability | Baseline and verification boundary |
| --- | --- |
| Core workflow and Visibility reads | The CLI's SQLite profile verified namespace provisioning, Workflow Task processing, exact history, and eventual indexing. |
| Modern Worker Deployments | Use current/ramping deployment version APIs. Server 1.32 is the last planned legacy Worker Versioning implementation. The modern adapter targets deployment versions. [Server 1.32 release](https://github.com/temporalio/temporal/releases/tag/v1.32.0) |
| Worker heartbeats | The Server 1.32.2 write path checks `frontend.WorkerHeartbeatsEnabled`. Inventory observations keep heartbeat age and status. [Server dynamic configuration](https://github.com/temporalio/temporal/blob/v1.32.2/common/dynamicconfig/constants.go) |
| Task queue priority and fairness | The matching service evaluates `matching.enableFairness` per task queue. Preserve reported settings and measurements. [Server dynamic configuration](https://github.com/temporalio/temporal/blob/v1.32.2/common/dynamicconfig/constants.go) |
| Standalone Activities | `activity.enableStandalone` enables execution APIs. Delayed start checks `activity.startDelayEnabled`. Pause, resume, reset, and option updates check `history.enableStandaloneActivityOperatorCommands`. Batch actions independently require `frontend.enableBatchOperationsForStandaloneActivities`. [Activity configuration](https://github.com/temporalio/temporal/blob/v1.32.2/chasm/lib/activity/config.go), [Server dynamic configuration](https://github.com/temporalio/temporal/blob/v1.32.2/common/dynamicconfig/constants.go) |
| Workflow Rules | In Server 1.32.2, creating, listing, describing, and deleting rules require `frontend.workflowRulesAPIsEnabled`. Manual triggering returns `UNSUPPORTED` even when rule administration is enabled. [Server frontend](https://github.com/temporalio/temporal/blob/v1.32.2/service/frontend/workflow_handler.go) |
| Task Issues | Server 1.32.2 publishes `TemporalReportedProblems` after the configured number of consecutive Workflow Task problems. Setting `system.numConsecutiveWorkflowTaskProblemsToTriggerSearchAttribute` to zero disables the attribute's updates. The standard fixture sets it to two. [Server dynamic configuration](https://github.com/temporalio/temporal/blob/v1.32.2/common/dynamicconfig/constants.go) |
| Worker configuration commands | `UpdateWorkerConfig` returns `UNSUPPORTED` on Server 1.32.2 even with `frontend.WorkerCommandsEnabled` set. [Server frontend](https://github.com/temporalio/temporal/blob/v1.32.2/service/frontend/workflow_handler.go) |
| Standalone Nexus | Treat start, lookup, and control as individually configured preview capabilities. [SDK guide](https://docs.temporal.io/develop/typescript/nexus/standalone-operations) |
| External Payload Storage | The pinned protobuf has `Payload.externalPayloads`. Driver configuration and storage-aware codec behavior require separate verification. [SDK release](https://github.com/temporalio/sdk-typescript/releases/tag/v1.26.0), [external storage](https://docs.temporal.io/external-storage) |
| Principal attribution | Server 1.32.2 uses the namespace flag `frontend.enablePrincipalPropagation`. The authenticated fixture enables it for one namespace and leaves the other at the default. The default JWT ClaimMapper and Authorizer derive the history principal from the signed JWT subject. [Pinned server configuration](https://github.com/temporalio/temporal/blob/v1.32.2/common/dynamicconfig/constants.go), [self-hosted attribution](https://docs.temporal.io/encyclopedia/workflow/workflow-execution/event#self-hosted-temporal) |
| Archival | Requires a configured history or Visibility archival backend and authorization for the requested source. [Server archival implementations](https://github.com/temporalio/temporal/tree/v1.32.2/common/archiver) |
| Workflow Streams | Optional application protocol. SDK/Server version alone cannot establish that a Workflow has registered its stream handlers. [SDK guide](https://docs.temporal.io/develop/typescript/workflows/workflow-streams) |

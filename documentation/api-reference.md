# Public API reference

Start with an operation contract. It names the input and output schemas, the resource it acts on, and the authorization and idempotency rules. Your server installs the operations it supports. Your browser calls them through the application's HTTP endpoint. A Svelte resource adds state for rendering, paging, and lifecycle to that same contract.

Look up public TypeScript exports under their import paths in the [Web](../packages/sempiternal-web/README.md), [Svelte](../packages/temporal-svelte/README.md), and [MCP](../packages/sempiternal-mcp/README.md) package READMEs. Find commands, flags, and MCP tools in the [operator reference](operator-reference.md).

## Core contracts and transport

| Import from | Use |
| --- | --- |
| `sempiternal-web` | Read `OperationDescriptor`, derive `OperationInput` and `OperationOutput`, or use `defineOperation` for a host extension. Handle `TemporalOperationError.detail` and `Capability` explicitly. |
| `sempiternal-web` | Use `resourceReferenceSchema` and `referenceKey` for exact identities. `WorkflowExecution` requires a Run ID. Use `WorkflowSelector` when the UI deliberately follows a chain. |
| `sempiternal-web` | Accumulate exact-run History with `emptyHistory` and `appendHistory`. Read recorded lineage, failures, pending work, Task Issues, and attribution with the selectors in the [History module](../packages/sempiternal-web/src/history.ts). Use `exportEncodedHistory` for a complete validated index plus replay metadata, and `workflowOperations.exportDiagnosticHistory` for a separately authorized redacted timeline. |
| `sempiternal-web` | Register typed application messages with `defineWorkflowMessages`. Store a query preset with `serializeQueryPreset` and `parseQueryPreset`. Use `taskIssuePreset` for the built-in Task Issues filter. |
| `sempiternal-web/http` | Create a scoped `OperationTransport` with `createHttpTransport`. Pass an `AbortSignal` and an operation timeout to `execute` when the caller owns cancellation. |
| `sempiternal-web/codecs` | Preserve the original wire payload with `projectPayload`. Supply `createHttpCodec` for authorized remote decoding. Use `payloadOperations` for server-controlled decoding and explicit external download. |
| `sempiternal-web/testing` | Use `createFakeTransport` to script deterministic replies, faults, and request races. |

The [core barrel](../packages/sempiternal-web/src/index.ts) lists the browser-safe operation families. Use `workflowOperations` for Visibility, exact Workflow reads, messages, lifecycle commands, History, and export. Use `workflowControlOperations` for policy-sensitive Workflow controls, `workerOperations` and `deploymentOperations` for Worker and queue state, and the Activity, Nexus, Schedule, batch, and namespace operation families for their respective resources. The [RPC inventory](api-coverage.json) maps released methods to installed operation IDs and evidence.

For a paginated Visibility view, pass the last page's cursor with the same criteria and scope.

```ts
import { workflowOperations } from 'sempiternal-web';
import type { ConnectionContext, VisibilityCriteria } from 'sempiternal-web';
import { createHttpTransport } from 'sempiternal-web/http';

export function readWorkflowPage(
  endpoint: URL,
  context: ConnectionContext,
  criteria: VisibilityCriteria,
  cursor?: string,
  signal?: AbortSignal,
) {
  const transport = createHttpTransport({ endpoint, context });
  return transport.execute(
    workflowOperations.search,
    { criteria, cursor },
    { signal },
  );
}
```

## Protobuf projections

[`protobuf-coverage.json`](protobuf-coverage.json) inventories every declared `oneof` in the pinned Temporal API. `gatewayReachable` means a group occurs in the request or response graph of an installed adapter. The server checks for conflicting variants throughout normalized protobuf observations, including repeated and mapped messages. A reachable field may be part of the SDK protocol or a raw observation.

History uses `event.type` to narrow `event.attributes`. `inspectFailure` exposes a typed `info` variant and keeps `cause` separate. `inspectTemporalLink` distinguishes both the target kind and the event-reference kind. A Workflow event link can name an event ID, a request ID, or the execution alone. Temporal UI's History guards and route checks are useful examples of the distinctions these projections make explicit. [Temporal UI event types](https://github.com/temporalio/ui/blob/f88de6aa96252647d1179e628273edf02cee07c3/src/lib/types/events.ts) · [Temporal UI links](https://github.com/temporalio/ui/blob/f88de6aa96252647d1179e628273edf02cee07c3/src/lib/utilities/event-link.ts)

Completed Workflow Updates carry a tagged `outcome`. Admitted and accepted Updates can be polled using their exact execution and Update ID. Standalone Activity and Nexus reads expose the same success or failure distinction when an outcome was returned. Successful Nexus outcomes contain one payload. Activity retry state is available separately when Temporal reports it. `inspectTemporalCallback` projects the recorded destination and its links. Use `inspectHistoryEventDetails` for nested failures, callbacks, links, and version inheritance. Use encoded History export for SDK replay.

| Operation family | Presence and validation rules |
| --- | --- |
| Workflow | Start and Signal-with-Start distinguish a new run from an existing run. The first Run ID is present when the server supplies deduplication evidence. Query rejection is a conflict. Completed Updates require one outcome, and Update-with-Start returns its ordered start and update results. Describe projects the recorded versioning override. Describe and Visibility rows expose a named status, with a numeric code for unknown values. |
| History and replay | A recognized event requires its matching attribute slot. A start event cannot inherit both pinned and auto-upgrade behavior. Encoded replay restores the original protobuf shape. |
| Task queues and deployments | Pollers and partitions are arrays. Statistics and configuration distinguish an absent report from zero values. Routing has explicit unversioned targets and ramp state. Deployment version statistics distinguish unrequested and unreported data. Deployment writes take an explicit version or unversioned target. Worker rows and heartbeat details expose named statuses, and deployment versions distinguish observed and unreported drainage. |
| Activities and Nexus | Start distinguishes new and reused runs. Describe requires execution info and returns callback arrays. Optional input and outcome still depend on request flags and lifecycle. Result polls distinguish pending and completed, and only asynchronous Nexus starts can supply an operation token. Registry endpoint targets, pending Nexus state, cancellations, and execution list rows have typed projections. |
| Visibility and schedules | Visibility counters expose decimal totals and positional payload values with per-group decimal counts. Schedule updates take the conflict token earned from Describe. Describe exposes pause state, policy, action allowance, and typed recent results. |
| Batch | Start selects either a Visibility query or exact executions. Describe models the returned selection and normalizes zero counts. A server can omit target information. |
| Namespace and cluster | Resource changes remain scoped. Search Attribute maps default to empty maps. Workflow Rule listing returns an explicit continuation cursor. Namespace lifecycle and archival states and Workflow Rule triggers and actions have typed projections. Server feature flags distinguish unreported capabilities from a reported false flag. Raw observations retain the underlying wire values. |
| SDK and control-plane RPCs | Worker task completions, matching internals, and service APIs without an installed adapter stay at the SDK boundary. The RPC inventory records their dispositions. |

On Temporal 1.32.2, a pinned override requires both an exact version and the pinned behavior enum. Auto-upgrade requires the selected boolean to be true. One-time routing requires an exact target and clears after a task completes there. [Temporal 1.32.2 override validation](https://github.com/temporalio/temporal/blob/v1.32.2/common/worker_versioning/worker_versioning.go#L751) · [Workflow Service protobuf](https://github.com/temporalio/sdk-rust/blob/c675c32469af707e1c979a7b808c70b4a0608b82/crates/protos/protos/api_upstream/temporal/api/workflowservice/v1/request_response.proto)

## Server ownership

Import `connectTemporal`, `createOperationExecutor`, and `createHttpHandler` from `sempiternal-web/server`. Keep the connection in the host, close it at shutdown, and use the host's request principal to build `RequestContext`. Install only the operation adapters that your endpoint serves. The [server barrel](../packages/sempiternal-web/src/server/index.ts) includes Workflow, Worker, Activity, Nexus, administration, payload, and Workflow Streams adapters.

Use `installOperation` to add a single application operation. An authentication adapter can use `createAuthorizationScopes` for opaque scope keys and `createSessionRefresh` for coalesced session refresh. The [HTTP contract test](../packages/sempiternal-web/test/http.contract.test.ts) shows the boundary between the request's claimed scope and the server principal.

The [fixture fetch host](../fixtures/temporal/workflow-stream-assertions.ts) installs a Workflow Streams adapter for a registered exact run. In SvelteKit form actions, `toTemporalActionResult` from `temporal-svelte/kit/server` preserves the typed failure envelope. See the [Kit action fixture](../fixtures/sveltekit/src/routes/+page.server.ts).

## Svelte resources

| Entry point | Use |
| --- | --- |
| `temporal-svelte` | `createReadResource` provides the finite read contract. Render `result.data`, initial and refresh errors, and loading state separately. `activate()` supplies a release function. Call `dispose()` at the owner boundary. |
| `temporal-svelte` | `createWorkflowSearchResource` owns the draft, committed criteria, accepted pages, and exact selection. Use `workflowSearchKey` to key a matching SSR seed. |
| `temporal-svelte` | Use `createWorkflowExecutionResource`, `createHistoryResource`, and `createPayloadResource` for exact-run state, bounded History, and separately authorized payload projections. |
| `temporal-svelte` | Create queue, Worker, deployment, standalone Activity, standalone Nexus, Schedule, and batch resources with the factories in the [domain resource module](../packages/temporal-svelte/src/domain-resource.svelte.ts). |
| `temporal-svelte` | Track operation outcomes with `createCommandTracker`. Share a caller-owned transport with `setTemporalTransport` and `getTemporalTransport`. |
| `temporal-svelte/attachments` | `activateResource` acquires a lifecycle lease. `loadMoreWhenVisible` delegates to the resource's own pagination method. |
| `temporal-svelte/kit` | Use `createVisibilityNavigation`, `readVisibilityCriteria`, and `createLoaderResource` for route-owned search. Use `createRemoteResource` for a finite remote and `createKitLiveQueryResource` for opt-in, cumulative live windows. |

The [plain Svelte fixture](../fixtures/svelte/src/App.svelte) binds an editable query to the resource and applies it on submit. The [Kit search page](../fixtures/sveltekit/src/routes/+page.svelte) seeds from a loader. The [remote page](../fixtures/sveltekit/src/routes/remote/+page.svelte) renders finite and live seeds and exposes targeted refresh and reconnect controls.

## Move a consumer onto the toolkit

- At the HTTP boundary, let your server construct the SDK client, choose the connection, and authorize each operation. Supply the browser a same-origin endpoint and an opaque scope identifier.
- In a view, decide who owns the first result. Pass a loader seed to the resource for SSR, or activate a transport-owned resource on mount. Give each search result its committed criteria and each history result its exact Run ID.
- For actions, render acceptance, completion, and terminal execution state as separate observations. If a response is lost, reconcile using the operation's correlation data. Normalize server and transport errors before exposing them to a view.
- When you add an operation, define its input, output, target, policy, and idempotency before installing its adapter. Add the exact RPC and scenario evidence to the inventory. See the [integration guide](integration.md#extend-a-domain).

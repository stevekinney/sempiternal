# Public API reference

Start with an operation contract. It names the input and output schemas, the resource it acts on, and the authorization and idempotency rules. Your server installs the operations it supports. Your browser calls them through the application's HTTP endpoint. A Svelte resource adds state for rendering, paging, and lifecycle to that same contract.

## Core contracts and transport

| Import from | Use |
| --- | --- |
| `temporal-integration` | Read `OperationDescriptor`, derive `OperationInput` and `OperationOutput`, or use `defineOperation` for a host extension. Handle `TemporalOperationError.detail` and `Capability` explicitly. |
| `temporal-integration` | Use `resourceReferenceSchema` and `referenceKey` for exact identities. `WorkflowExecution` requires a Run ID. Use `WorkflowSelector` when the UI deliberately follows a chain. |
| `temporal-integration` | Accumulate exact-run History with `emptyHistory` and `appendHistory`. Read recorded lineage, failures, pending work, Task Issues, and attribution with the selectors in the [History module](../packages/temporal-integration/src/history.ts). Use `exportEncodedHistory` for a complete validated index plus replay metadata, and `workflowOperations.exportDiagnosticHistory` for a separately authorized redacted timeline. |
| `temporal-integration` | Register typed application messages with `defineWorkflowMessages`. Store a query preset with `serializeQueryPreset` and `parseQueryPreset`. Use `taskIssuePreset` for the built-in Task Issues filter. |
| `temporal-integration/http` | Create a scoped `OperationTransport` with `createHttpTransport`. Pass an `AbortSignal` and an operation timeout to `execute` when the caller owns cancellation. |
| `temporal-integration/codecs` | Preserve the original wire payload with `projectPayload`. Supply `createHttpCodec` for authorized remote decoding. Use `payloadOperations` for server-controlled decoding and explicit external download. |
| `temporal-integration/testing` | Use `createFakeTransport` to script deterministic replies, faults, and request races. |

The [core barrel](../packages/temporal-integration/src/index.ts) lists the browser-safe operation families. Use `workflowOperations` for Visibility, exact Workflow reads, messages, lifecycle commands, History, and export. Use `workflowControlOperations` for policy-sensitive Workflow controls, `workerOperations` and `deploymentOperations` for Worker and queue state, and the Activity, Nexus, Schedule, batch, and namespace operation families for their respective resources. The [RPC inventory](api-coverage.json) maps released methods to installed operation IDs and evidence.

For a paginated Visibility view, pass the last page's cursor with the same criteria and scope.

```ts
import { workflowOperations } from 'temporal-integration';
import type {
  ConnectionContext,
  VisibilityCriteria,
} from 'temporal-integration';
import { createHttpTransport } from 'temporal-integration/http';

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

## Server ownership

Import `connectTemporal`, `createOperationExecutor`, and `createHttpHandler` from `temporal-integration/server`. Keep the connection in the host, close it at shutdown, and use the host's request principal to build `RequestContext`. Install only the operation adapters that your endpoint serves. The [server barrel](../packages/temporal-integration/src/server/index.ts) includes Workflow, Worker, Activity, Nexus, administration, payload, and Workflow Streams adapters.

Use `installOperation` to add a single application operation. An authentication adapter can use `createAuthorizationScopes` for opaque scope keys and `createSessionRefresh` for coalesced session refresh. The [HTTP contract test](../packages/temporal-integration/test/http.contract.test.ts) shows the boundary between the request's claimed scope and the server principal.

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

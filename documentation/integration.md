# Integration contracts

## Scope and transport

Create a connection with `connectTemporal` once per trusted configuration and close it during host shutdown. It disables SDK gRPC retries by default. When supplying a preconfigured SDK connection, configure its interceptors to respect command-specific idempotency. The host passes SDK connection credentials and owns application credentials separately.

Install explicit operation families with `createOperationExecutor`, then expose the executor through `createHttpHandler`. Configure the trusted application origin, authenticate each request, and return the opaque connection and authorization keys assigned to that session. Namespace grants, per-operation authorization, and endpoint administration policy belong to the host. Authorize codec access and history export independently. The application owns OIDC login, cookie issuance, and session refresh. `createSessionRefresh` can coalesce its refresh calls. Replace the authorization key and revoke the previous context on logout, permission changes, or principal change.

A command through the Fetch route requires a same-origin POST with JSON. The executor validates the version and operation input before dispatch. Transport errors after sending a command can have `UNKNOWN_OUTCOME` and `reconcile-first` guidance. Retain the returned correlation and reconcile the exact target before another submission. Query and history reads operate independently of cancellation requests. An idle observation aborts at session expiry or revocation and revalidates authorization every five seconds by default. The host controls revocation across processes.

`recordedAttribution` returns the principal supplied in a History event and the recorded client identity as separate fields. `principalAvailable` indicates whether the server supplied one. A host with a shared service credential will see that credential's principal on its service requests. The application session and its authorization audit belong to the host.

Use `ResolveResourceLink` when your application renders a link from a saved reference. The callback can return `undefined` for resources your application has no route for. The destination still needs to authorize the read.

```ts
import type { ResolveResourceLink } from 'sempiternal-web';

const resolveResourceLink: ResolveResourceLink = (reference) => {
  if (reference.kind !== 'workflow-execution') return undefined;
  const path = [
    reference.connectionId,
    reference.namespace,
    reference.workflowId,
    reference.runId,
  ].map(encodeURIComponent);
  return `/workflows/${path.join('/')}`;
};
```

## Remote deployment

Run Temporal Server, the standalone Web UI, and the MCP gateway as separate processes. The Temporal frontend exposes gRPC. The UI and the MCP gateway each connect to that frontend and own different HTTP interfaces.

| Connection | Authentication and configuration |
| --- | --- |
| Browser to the standalone UI | Configure the UI’s OIDC client, callback URL, and session handling. If the UI sits behind public HTTPS ingress, start it with `--public-origin` set to that HTTPS address and register `<public origin>/auth/sso/callback` as the callback. |
| Standalone UI to Temporal | Set the Temporal address and TLS trust. Set a client certificate and key when the frontend requires mTLS. Configure browser sign-in so the UI receives a token the Temporal frontend accepts. |
| MCP client to the HTTPS gateway | Mount the MCP resource and its OAuth metadata endpoint. Validate access tokens for that resource and grant exact operation and namespace scopes. |
| MCP gateway to Temporal | Give the gateway its own Temporal service credential and TLS configuration. Set a separate client certificate and key when required. The gateway validates the MCP token locally and uses its Temporal credential upstream. |

Use `sempiternal ui start` for the bundled UI and `createMcpGateway` for the hosted MCP resource. Keep private keys and service credentials on the hosts that use them. Wire the gateway's audit callback into your audit sink and close the gateway with the host. [Standalone UI configuration](../cli/README.md#run-the-web-ui-separately) · [MCP gateway mounting and scope grants](../packages/mcp/README.md#deploy-the-mcp-gateway)

| Check | What it exercises |
| --- | --- |
| `pnpm test:oidc` | The standalone UI signs in and refreshes through a fixture identity provider, then reads a seeded Workflow Run. The HTTPS MCP gateway reads the same Run. The test checks credential separation and MCP audit redaction. The Temporal server is embedded. |
| `pnpm test:official-oidc` | The same checks against the official Temporal Server image’s native mTLS and JWT frontend. Run it explicitly with a local Docker daemon. |

Both checks use loopback and disposable credentials. The standalone UI is reached over local HTTP and the MCP gateway over fixture HTTPS. Before a production rollout, repeat the sign-in, exact-run read, scope denial, and audit checks through your actual HTTPS ingress and identity provider. Confirm the public OIDC callback, OAuth metadata URL, and upstream credential rotation with the deployment configuration.

## Activity commands

Standalone Activity commands use the namespace, Activity ID, and Activity run ID. Workflow-attached operator commands use an exact Workflow run and Activity ID. Option updates send a field mask for the fields present in `change.options`. Use `{ kind: 'restore-original' }` to explicitly restore the server's recorded options. A successful operator response acknowledges the command. Read the execution or pending Activity to observe its state.

Async completion, failure, heartbeat, and cancellation reporting accept an exact Workflow run and Activity ID or an opaque task token. Register a token grant through a trusted Worker-to-host path. Configure `createActivityOperations` with `authorizeActivityToken` to check the token against that grant, including the principal, namespace, connection, and action. The adapter denies token-based commands when the verifier is absent or the grant fails. Keep tokens out of logs and public read responses. Reporting cancellation acknowledges a server cancellation request from an external Activity worker.

For standalone Activity batches, pass an `exact-activities` or `activity-query` target to `batchOperations.start`. A single exact batch uses one authorized connection and namespace, and the host authorizes each target for the requested action. Grant query-based batches only when the caller may act on all executions the supplied query can select. Observe the job and its targets after an accepted start. The server can enable Activity batch actions independently of individual operator commands.

For a bounded Workflow batch, pass an `exact` target with exact Workflow and Run IDs. `batchOperations.stop` acknowledges a stop request. Read `batchOperations.describe` and then describe individual executions to see which actions took effect. Server 1.32.2 reported a stopped job as Failed even though it had already terminated some targets. A completed batch can report a mix of successful and failed target actions.

## Workflow Rules

`namespaceOperations.createRule` registers an Activity predicate and a `pause-activity` action. Scope the rule with a Workflow Visibility predicate and set an expiry where appropriate. The pinned frontend persists the rule in namespace configuration, so observing the new definition and its effect on an Activity are separate steps. The adapter reports `DISABLED` when rule administration is disabled and `UNSUPPORTED` when the service rejects manual triggering. See [server prerequisites](compatibility.md).

## Resource ownership

Construct a resource with a getter for its inputs. For a transport-owned read, seed `{ key, data, receivedAt }` from SSR where possible. The resource reuses a matching seed when it acquires its first activation lease. A component can acquire a lease with the `activateResource` attachment, and a parent can share the resource through Svelte context. Dispose the resource when its owner is destroyed. `refresh()` resolves after current work succeeds. Superseded or canceled reads reject with `CANCELED` and leave the replacement's visible errors alone.

`createWorkflowSearchResource` keeps the draft query, committed criteria, and snapshot criteria separate. A commit may navigate, and Visibility can converge after the first successful read. Refresh starts at page one. Load-more preserves accepted rows on recoverable failures and uses the server's opaque continuation token. A denied read clears protected results and selection. Focus refresh, reconnect refresh, polling, and previous-query rows are opt-in.

The toolkit passes raw Visibility syntax through to Temporal. Rendering only the first page can leave results unseen. Follow the continuation token even when a page fills the requested size, since the next page can be empty. Visibility queries and counts reflect index updates asynchronously. [List Filter syntax](https://docs.temporal.io/list-filter)

Use `createLoaderResource` when a Kit loader already owns a read. Declare an invalidation dependency for direct SDK calls and invalidate that dependency for targeted refresh. Use `createVisibilityNavigation` to commit criteria with ordinary navigation, or a native GET form.

For a finite remote query, await it in a server loader, validate the successful output, and pass that data to `createRemoteResource` as `initial`. Supply the operation contract and a query that returns the versioned protocol envelope. Render `resource.result` to reuse the seed after hydration and call `resource.refresh()` for a targeted refresh. The adapter validates the envelope and successful output, rejects the refresh with a `TemporalOperationError` for expected domain errors, and publishes the same DTO in resource state. The adapter exposes the raw Kit query as `awaitable`, stable for the same input and scope. Pass a client-safe scope key in the remote arguments to partition Kit's cache, and check authorization independently from the server request. A traditional `{#await}` of that query rendered the pending branch in the pinned SSR fixture. [Kit remote fixture](../fixtures/sveltekit/src/routes/remote/+page.svelte) · [Svelte await documentation](https://svelte.dev/docs/svelte/await)

A live query can yield a protocol failure envelope and terminate its stream. The adapter preserves the error DTO and clears protected rows on authorization failure, while recoverable failures leave the last accepted snapshot available. The fixture injects validation, authorization, conflict, codec, and unknown-outcome failures through Fetch, forms, and both Kit remote paths.

### Opt in to a Kit live query

With Kit remote functions enabled, call `createKitLiveQueryResource` from `temporal-svelte/kit` with a host `query.live` factory. To render a seed, await the remote from a server loader. Kit takes its first yield and closes the server iterator. Pass `initial` with the window as `data`, its `receivedAt` timestamp, `key`, and `scopeKey`. Render `result.data` and call `connect()` from a browser control. Use `disconnect()` to stop observation and retain the accepted snapshot. Call `dispose()` when the owner is destroyed. [SvelteKit remote functions](https://svelte.dev/docs/kit/remote-functions#query.live)

Pass criteria and `resume.offset`, `resume.windowId`, and `resume.expiresAt` as explicit query arguments. Derive authorization from the server request and check it on each connection and before emitting protected data. The client scope key partitions local state and cache identity. Clamp the deadline to the server's own clock and observation limit, bound underlying waits and window bytes, and close the iterator by that deadline even when idle. Kit 3.4.0 can leave an outstanding iterator read pending until the next yield or transport close. The adapter stops accepting its values immediately and the server deadline bounds that remaining work.

Yield cumulative, contiguous `KitLiveWindow` values. For example, with resume offset `4`, emit `{ fromOffset: 4, entries: [entry4] }`, then `{ fromOffset: 4, entries: [entry4, entry5] }`. Kit may coalesce pending emissions. The adapter consumes the entire unseen suffix, retains only `maxEntries`, and rejects a gap before advancing the cursor. End the iterator to report a terminal window, or set `rotate: true` on its final yield to open another window while the same browser owner stays connected. `reconnect()` passes the last accepted offset under a fresh window ID. A new input or scope starts idle, and a denied observation clears protected rows. See the [server fixture](../fixtures/sveltekit/src/routes/remote/live.remote.ts) for a complete example.

## History and payloads

Canonical observations contain decimal strings for protobuf 64-bit values, numeric enums, nanosecond timestamps, base64 bytes, and opaque cursors. History indexing keeps event identities and known causal edges. Gaps, coverage limits, and retention truncation remain visible. The pinned SDK projection preserves decoded known fields and numeric unknown enum values. Unknown binary fields outside the compiled schema are not part of the inspection DTO.

History reads return `HistoryEvent` with `type`, one `attributes` object, and shared event `metadata`. A check against a concrete `type` narrows `attributes` to that protobuf message's wire fields. The adapter validates that the recorded event code and protobuf attribute slot agree. The `unknown` variant preserves an unrecognized numeric `eventType` and shared metadata, with `attributes: null`. A timestamp retains the protobuf's provided seconds and nanoseconds. An omitted component represents zero.

```ts
import type { HistoryEvent } from 'sempiternal-web';

function recordedAttempt(event: HistoryEvent) {
  if (event.type === 'workflow-execution-started')
    return event.attributes.attempt;
}
```

`workflowOperations.exportHistory` and `exportEncodedHistory` return the replay layout. Each exported event uses the original numeric code and protobuf attribute field name, with the encoded payloads and fields from the SDK observation. Pass the exported `history` to the SDK replay API.

Use `workflowOperations.reverseHistory` for finite, newest-first pages from an exact run. Continue with its own cursor. Use forward pages for the incremental causal index and archive reads.

Use `recordedRunLineage` with an exact-run history index to read the first, original, previous, and next Run IDs where the sample contains their source events. Each link carries the event ID that supplied it. The `workflow-chain` selector resolves the latest run, while an exact execution selector keeps its Run ID. A reused Workflow ID can start a new chain. The legacy `cronSchedule` start option creates a Workflow run chain independently of the Schedule service. [Temporal Cron Jobs](https://docs.temporal.io/cron-job)

Use `workflowOperations.prepareReset` to validate a recorded Workflow Task boundary and capture the current Run ID and status at the reported observation time. The result records the host's capability decision, or `unknown` if the host did not report one. The reset command rechecks capability, authorization, boundary, and current run before dispatch. Prepare again if the current run changed. The reset acknowledgement provides the resulting Run ID for exact navigation.

Use `suggestWorkflowReads` to derive finite next reads from the exact-run Describe receipt and History index. It reports missing observations and cites receipt times for stale or incomplete observations. It preserves a fresh continuation token and starts a new traversal when History has gaps, was truncated, or is stale.

Use `namespaceOperations.health` for the configured frontend's gRPC health status. Pass a Node SDK `Connection` to `createAdministrationOperations` for this read. Connection implementations without a health service return `UNSUPPORTED`. A serving frontend establishes endpoint readiness. Worker readiness and Visibility convergence use their own observations.

Server 1.32.2 enables Workflow pause through `frontend.WorkflowPauseEnabled`. After a pause acknowledgement, Describe reports `PAUSED` and exposes the reason in `workflowExtendedInfo.pauseInfo`. The server can still record Signals while paused. Resume lets the Worker process those Signals. [Temporal Workflow Pause](https://docs.temporal.io/workflow-pause)

On a `createHistoryResource`, `connect()` gives the long poll ownership of the exact-run snapshot and resumes from its last accepted cursor. Retryable long-poll deadlines back off between 100 ms and one second. A `gap` connection state preserves the partial snapshot and stops automatic progression. Call `read.refresh()` to restart from page one, then reconnect after a gap-free read. When a proxy cannot keep an observation open, use finite `read.refresh()` and `loadMore()` with the same run reference. `disconnect()` aborts observation work. Use `requestCancellation()` for workflow cancellation.

History and Visibility archival have separate cluster and namespace settings. Set `historyArchival` or `visibilityArchival` when registering or updating a namespace. Request `source: 'allow-archive'` on a history read to allow fallback and inspect the response's `source` to see which store supplied it. Archived Visibility uses a separate operation and preserves its archive provenance. Disabled archival reports `DISABLED` for archived Visibility reads.

Use `taskIssuePreset(namespace)` to find open Workflows with server-reported Workflow Task problems. `observedTaskIssues` preserves the raw indexed payload and exposes the decoded keywords, category, and cause when available. The result carries Visibility provenance because the index can lag the exact execution. Workflow Task failures and terminal Workflow failures have distinct history events.

Keep a raw Payload untouched. Choose an in-process codec chain, a configured server endpoint, or a configured browser codec client for an opt-in decoded projection. Browser codecs use independently configured authentication. A cross-origin codec needs CORS for the application origin, POST, and `X-Namespace`. Enable credentials only where the codec has its own cookie session and accepts credentialed requests. Keep original bytes, codec provenance, and interpreted values in separate fields. A conventional codec endpoint cannot resolve external references. Storage-aware endpoints may preserve references on decode and resolve one reference through an explicit download.

For a browser-only codec, the server can call `createPayloadResource().refresh()` with that codec's configured provenance and serialize the raw `result` as the seed. Configure the same codec identity in the client and pass the seed as `initial`. The first activation decodes the raw seed after hydration. Keep the original payload visible during decoding and render codec errors alongside it. When sharing this resource through Svelte context, each attached consumer holds a lease on the same read.

Encode application mutation values once through the SDK converter or submit an already encoded Payload through the raw service path. Search Attribute values follow the indexing contract. Use the SDK Workflow bundle and converter metadata when replaying an encoded history export. A replay verifies the selected execution history and Workflow bundle.

Use `workflowOperations.exportDiagnosticHistory` to export an exact run's event IDs, numeric types, and timestamps. The file includes the exact execution reference, observation source, and a versioned manifest listing those retained event fields. The projection discards all event attributes, including payloads, identities, and free-form text. It carries `mode: 'redacted-diagnostic'` and `replayable: false`. It works for an open run and requires both the `temporal.history.export-diagnostic` and `temporal.history.page` grants. Encoded replay export has its own authorization action.

## Application messages

Register a Workflow type and its versioned Query, Signal, and Update contracts with `defineWorkflowMessages`. The approval fixture uses the same registry to name its handlers, validate decisions before acceptance, and parse the application's query and result payloads. Its projection ties the decision state to the exact run and the observed Query receipt.

Poll an accepted Update with its original run and Update ID. The fixture stops its first Worker after acceptance, submits a release Signal while the queue is offline, and polls through a new transport after Worker replacement. Expiry and decision conflicts are checked at acceptance. A withdrawal after acceptance appears as a completed Update carrying a failure.

## Nexus operations

Grant endpoint mutations separately from endpoint observations and Workflow access. Use the endpoint version for update and delete. The attached operation uses the caller's exact Workflow run and its scheduled event ID. Follow a recorded Workflow link to inspect the handler in its own namespace. Keep the handler's operation token opaque.

In Svelte, use `createNexusEndpointResource` to read a registry record and `createAttachedNexusResource` to observe one scheduled operation in the caller's exact run. Use `createStandaloneNexusResource` for an independent execution. Each resource delegates to its corresponding transport operation and keeps the authorization scope in its read key.

Standalone start returns an acknowledgement and an exact run ID. Pass that run ID to subsequent observations and controls. The result operation waits for closure and remains subject to observation cancellation and reauthorization. After sending a cancellation, read the execution to distinguish a recorded request from its eventual outcome.

## Observe a Workflow Stream

For workflows using `@temporalio/workflow-streams`, install `createWorkflowStreamOperations` on the server and supply `registeredClient`. Return a configured SDK `Client` only for known stream-enabled runs, in their exact namespace. The host also authorizes the offset query and each observation. A poll uses the SDK's long-poll Update with an idempotent ID. Workflow execution and the accepted Update continue after an HTTP disconnect. Reuse the same cursor to resume the poll. [Workflow Streams](https://docs.temporal.io/develop/typescript/workflows/workflow-streams)

Call `createWorkflowStreamSubscription` with an exact execution and its selected topics. Begin with `start()` and consume `observe(cursor, { signal })` through async iteration. Process the whole batch before saving its returned cursor. The iterator fetches a batch only when the consumer asks for it. The adapter accepts up to 25,000 items and four million encoded characters per SDK response. Offsets are global to the stream, so a topic filter can skip offsets. An unfiltered restart reports `retainedFrom` when the log begins after zero.

On `truncated`, the cursor records the requested offset. Call `start()` explicitly to accept the retained suffix. On `draining`, reconnect with the same cursor to observe the subsequent close. A `closed` frame may carry an exact Continue-as-New successor. Create a new subscription for that registered run. Carry the offset over only if the Workflow startup contract preserves stream state across runs.

## Extend a domain

Add a typed operation with a stable ID, strict input schema, response schema, target reference, and authorization action. Install an explicit implementation that supplies the selected namespace to the official SDK RPC. Update the owning RPC entries and regenerate the coverage files. Verify behavior in the appropriate pinned-server fixture before advertising the capability. A provider can implement separate evidence for business approvals, external metrics, or an authenticated principal. Use the host link resolver with exact execution references.

`namespaceOperations.clusterInformation` and `namespaceOperations.indexSearchAttributeSchema` require connection-level authorization. For a namespace's available fields, use `namespaceOperations.searchAttributeSchema`. Use `scheduleOperations.matchingTimes` to preview times in a supplied range. Observe the linked Workflow run to confirm a Schedule execution.

Pass the conflict token from `scheduleOperations.describe` to `scheduleOperations.update`. On Server 1.32.2's workflow-backed scheduler, a stale token can receive an acknowledgement because the scheduler checks the token after accepting the request. Read the Schedule back to confirm which definition took effect. Manual triggers and backfill can run while paused. Backfill accepts up to three windows of at most 24 hours each. Use the Workflow ID and Run ID from each action record to examine the resulting Workflow. [Temporal Schedule documentation](https://docs.temporal.io/develop/typescript/workflows/schedules)

Deployment operations use a namespace, deployment name, and build ID where applicable. Use a conflict token from Describe to guard against intervening changes when setting or clearing a manager. Version deletion respects drainage by default. Passing `skipDrainage` can strand open Workflows pinned to that version until an operator moves them to another build.

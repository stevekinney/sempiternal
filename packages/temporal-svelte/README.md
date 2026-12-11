# temporal-svelte

`temporal-svelte` adds reactive resources to the scoped operation contracts from `sempiternal-web`. Give a resource one owner for its data. Pass an SSR result from a loader, or activate a transport-owned resource in the browser. The root and attachments work in plain Svelte 5. The Kit entry points require SvelteKit.

The package declares a `~5.58.0` Svelte peer and an optional `~3.4.0` Kit peer. When you install the local tarball, resolve its `sempiternal-web` dependency to the matching local core archive with a package manager override. [Svelte documentation](https://svelte.dev/docs/svelte/overview) · [SvelteKit documentation](https://svelte.dev/docs/kit/introduction)

For a Temporal endpoint that requires mutual TLS, configure the Node gateway’s SDK connection with the client certificate and key. Pass its HTTP transport to your Svelte resources as usual. The gateway keeps the private key and uses the same credentials for its diagnostics. [Gateway mTLS setup](../sempiternal-web/README.md#mutual-tls-gateways)

Choose a resource based on who owns the data. Use a finite resource when the component owns the read, a loader resource when the route already owns the result, and a live query when you need a resumable observation. For an authenticated remote cluster, build the transport in your application and keep Temporal credentials on its Node gateway. [Remote deployment guide](../../documentation/integration.md#remote-deployment)

## `temporal-svelte`

### Finite reads

`createReadResource` creates a `ReadResource` from `ReadResourceOptions`. Supply `operationId`, `readInput`, `key`, `scopeKey`, and an abortable `read`. Use `initial` to pass a matching SSR result. `keepPrevious` can keep rows visible across criteria changes in the same scope. `shouldRefreshSeed`, `shouldReadAutomatically`, and `onAuthorizationFailure` customize the read policy. The `freshness` options enable stale time, polling, focus, or reconnect revalidation.

| Member | Use |
| --- | --- |
| `result` | Read the accepted `ResourceResult` with `key`, `data`, and `receivedAt`. A successful empty result still has data. |
| `isInitialLoading`, `isRefreshing` | Distinguish a read with no accepted snapshot from one that can keep showing data. |
| `isStale`, `isPreviousResult` | Distinguish stale current data from an explicitly retained result for earlier criteria. |
| `initialError`, `refreshError` | Read initial and background errors separately. An ordinary refresh failure preserves accepted data. An authorization failure clears protected data. |
| `refresh()`, `invalidate()` | Revalidate the current resource explicitly or mark it stale for later. `refresh()` rejects with a normalized error, including `CANCELED` if superseded. |
| `activate()`, `dispose()` | Acquire a browser lifecycle lease with an idempotent release function, or permanently dispose the owner. The last lease releases automatic observation work. |

### Search and exact-run detail

| Export | Contract |
| --- | --- |
| `createWorkflowSearchResource`, `WorkflowSearchResource` | Supply a `transport` getter, `readCriteria`, and `commitCriteria`. Optional `initial`, `pageSize`, `keepPrevious`, and `freshness` configure the finite read. `draftQuery` and `setDraftQuery` manage edits. `applyQuery` commits once and resets pagination when criteria change. `criteria` is committed state. `selection` and `setSelected` use exact references. `loadMore`, `isLoadingMore`, and `paginationError` track cursor paging separately from refresh. |
| `SearchResult`, `SearchSource`, `workflowSearchKey` | A result pairs a Visibility page with its criteria. `SearchSource` pairs the criteria with its transport. Build an SSR seed key from the criteria and the transport's connection and authorization context. |
| `createWorkflowExecutionResource` | Supply `transport` and `readTarget` with a deliberate exact or chain selector. Use `read` for the finite resource and `commands` for the tracker. `requestCancellation`, `terminate`, and `sendSignal` act on the captured execution. `dispose` closes both owners. |
| `createHistoryResource` | Supply `transport`, `readExecution`, and optionally `initial`, `pageSize`, and `retention`. Use `read` for the indexed snapshot and `loadMore` for finite pages. `connect`, `disconnect`, `connectionState`, `connectionError`, and `paginationError` track an ordered, resumable exact-run observation. `activate` leases it and `dispose` releases ownership. |
| `createPayloadResource` | Supply `scope`, `readPayload`, a `decoder` getter, and optional `interpreters` or `initial`. Render the original wire payload alongside its scoped projection. A browser-only decoder starts after activation. |

```svelte
<script lang="ts">
  import { onDestroy } from 'svelte';
  import { createWorkflowSearchResource } from 'temporal-svelte';
  import { activateResource } from 'temporal-svelte/attachments';
  import type { OperationTransport } from 'sempiternal-web';

  let { transport }: { transport: OperationTransport } = $props();
  let criteria = $state({ namespace: 'default', query: '' });
  const search = createWorkflowSearchResource({
    transport: () => transport,
    readCriteria: () => criteria,
    commitCriteria: (next) => {
      criteria = next;
    },
  });
  onDestroy(search.dispose);
</script>

<ul {@attach activateResource(search)}>
  {#each search.result?.data.entries ?? [] as { execution } (execution.runId)}
    <li>{execution.workflowId}</li>
  {/each}
</ul>
```

### Operational resources and commands

The finite operational factories take a `transport` getter, `readTarget`, and optional `initial` and `freshness` options. Replace the scope or target when the user changes connection, namespace, or execution.

For any operation installed by your gateway host, call `transport.execute(operation, input)` with the matching typed contract from `sempiternal-web`. Use that call as the read callback in `createReadResource` or the dispatch callback in `createCommandTracker.run`. The same contract drives command-line and MCP discovery when the host uses `createTemporalOperator`.

For replay results in the browser, let your host select an approved Workflow bundle and run replay with `sempiternal-web/server/replay`. Use `replayReportSchema` from `sempiternal-web` to validate the response. Track the request with `createCommandTracker` if your host exposes an action, or load a stored report with `createReadResource`.

To start a server configured by `temporal.config.yaml`, register the YAML under a server preset on your Node host. Dispatch `hostOperations.serverStart` through `createCommandTracker` with `{ preset: 'development' }`. Host authorization controls access to the preset. [Host configuration and authorization](../../cli/README.md#host-managed-commands)

Use `doctorOperation` and `schemaOperation` with `createReadResource` to display connection checks and installed schemas from an authorized host. Use the status contracts in `hostOperations` with the same resource API. Use `createCommandTracker` for host start, stop, sign-in, sign-out, or replay calls. Pass the preset name approved for the user by your host.

Use `operationCapabilitiesOperation` with `createReadResource` to check the exact calls a page offers. Read `projectStatusOperation` through the same transport and set a polling freshness policy when a page needs repeated samples. Use `inspectWriteReceiptOperation` to display local write evidence before querying Temporal through `reconcileReceiptOperation`. The saved-view bundle operations work through the usual read resource and command tracker.

| Export | Use |
| --- | --- |
| `createWorkerResource` | Read an exact Worker instance key. A display identity can identify multiple instances. |
| `createDeploymentResource` | Read a Worker Deployment by namespace and deployment name, including routing and version drainage. |
| `createStandaloneActivityResource`, `createStandaloneNexusResource` | Read a standalone execution by its exact namespace, ID, and Run ID. |
| `createNexusEndpointResource`, `createAttachedNexusResource` | Read an endpoint by registry ID or a Workflow's attached Nexus operation by exact caller run and scheduled event ID. Supply `transport` and `readTarget` getters, with optional `initial` and `freshness`. |
| `createScheduleResource`, `createBatchResource` | Read Schedule state or batch progress by the namespace and resource identifier. |
| `createTaskQueueResource` | Supply `transport`, `readQueue`, and optional `sections`. Use `queue` and `section(name)` to access independent observations. A literal section name infers the type of `result.data` after the section is ready. For example, `section('statistics')` gives a reported or unreported statistics result. `refresh(section)` targets one section. `activate` and `dispose` manage the shared lifecycle. |
| `createTaskQueueDiagnosisResource`, `TaskQueueDiagnosisTimelineEntry` | Supply `transport` and a `readTarget` containing the queue diagnosis input. The returned `resource` uses the shared typed transport and abort signal. Use `refresh` to read and `cancel` to abort. Render `summary`, `timeline`, and `followUps` for a status panel, sample timeline, and linked next checks. |
| `createCommandTracker` | Provide a `scopeKey`, optional `invalidate` callback, and optional `maximumHistory`. `run(descriptor, target, dispatch, correlation)` records pending, successful, and failed invocations without conflating command acceptance with execution completion. Use `commands`, `forTarget`, and `dispose` to read or release that state. Each entry carries `requiresWorker` from the descriptor. A failed entry carries `worker` when the server reported the task queue's recent pollers, so a page can say that no worker is polling instead of showing a bare timeout. |
| `setTemporalTransport`, `getTemporalTransport` | Install and read a caller-owned `OperationTransport` in the current Svelte component tree. |

Use `workflowExplainOperation` with `createReadResource` to show status, pending work, and cited History events for an exact Workflow Run. Pass the `execution` reference to `transport.execute` and use `referenceKey(execution)` for the resource key. The report distinguishes unavailable data and unknown blockers so the view can show what was observed. [Workflow explanation contract](../sempiternal-web/README.md#explain-a-workflow-run)

Use `historyCorpusCaptureOperation` with `createReadResource` to freeze a selected list of exact runs. Save the returned artifact as a unit and use `verifyReplayCorpus` to validate imported files. To run a saved corpus from Svelte, dispatch `hostOperations.historyReplay` with the approved host preset through `createCommandTracker`. [Replay corpus contract](../sempiternal-web/README.md#freeze-a-replay-corpus)

Use `resetPlanOperations.discover` and `resetPlanOperations.prepare` with `createReadResource` to review a recorded reset point and the current Run that would be affected. Pass the explicitly reviewed digest through `createCommandTracker` when calling `resetPlanOperations.apply`. Use `savedViewOperations` through the same transport for a host-owned view directory. For approved development presets, use `worktreeDevelopmentOperations.status` in a read resource and dispatch `up` or `down` through the command tracker.

Use `applicationManifestOperation` from `sempiternal-web` with `createReadResource` to load project-declared Workflow and message schemas for the current namespace. Use the returned revision and provenance alongside the schemas when building forms or displaying available commands. Submit through the usual typed operation transport so the gateway checks declared arguments before dispatch. [Application manifest contract](../sempiternal-web/README.md#declare-application-contracts)

For incident capture, use `createReadResource` with `incidentCaptureOperation` from `sempiternal-web`. Pass the exact `execution` reference to `transport.execute` in the read callback and use `referenceKey(execution)` for the resource key. Save the returned JSON artifact as-is. Only request `includeReplayHistory: true` from an explicit user action, then handle that result as application data. [Incident capture contract](../sempiternal-web/README.md#capture-an-incident)

Use `historyCompareOperation` with `createReadResource` to compare two incident captures through the same transport. Key the resource by the pair of selected artifacts so replacing either capture refreshes the comparison. To compare sensitive replay attachments entirely in the browser, call `compareIncidentHistories` from `sempiternal-web` directly. [History comparison contract](../sempiternal-web/README.md#compare-incident-histories)

## `temporal-svelte/attachments`

`activateResource` accepts a resource and releases its lifecycle lease when the element detaches. `loadMoreWhenVisible` accepts the paging resource and optional `IntersectionObserverInit`, calls `loadMore` on intersection, and disconnects on teardown. The resource owns paging, duplicate request guards, and error state.

## `temporal-svelte/kit`

| Export | Contract |
| --- | --- |
| `readVisibilityCriteria`, `createVisibilityNavigation` | Read `namespace` and `query` from a URL, with a known namespace fallback. The navigation adapter supplies `readCriteria` and `commitCriteria` using ordinary Kit navigation. |
| `LoaderSnapshot`, `createLoaderResource` | Adopt the current loader snapshot by getter. Use a success result or `{ key, error }` and a targeted invalidation callback. Recoverable same-key errors retain accepted data. |
| `createRemoteResource` | Supply `operation` with its descriptor and output schema, `readInput`, `key`, `scopeKey`, a finite `query` that returns a protocol envelope, and optional `initial` with validated output. `resource.refresh()` validates the envelope and output, reports typed failures, and clears protected snapshots on authorization failure. `awaitable` exposes the underlying query for that key and scope. |
| `createKitLiveQueryResource`, `KitLiveQueryStatus` | Opt in to `query.live` with `operationId`, `readInput`, `key`, `scopeKey`, and a `query` factory. Optional `initial` carries the first SSR window and its scope. `maxEntries` bounds the retained snapshot and each accepted window. `windowMilliseconds` supplies a requested deadline. Read `result`, `status`, `connected`, and `error`. Start with `connect()`, resume with `reconnect()`, retain the current snapshot with `disconnect()`, and close ownership with `dispose()`. |
| `KitLiveResume`, `KitLiveWindow`, `KitLiveSnapshot` | Pass `offset`, `windowId`, and `expiresAt` to the remote. Yield contiguous cumulative windows with `fromOffset` and `entries`. Set `rotate: true` on a final yield to resume at the accepted offset. Yield a protocol failure envelope for an expected terminal error. Read retained `entries`, `fromOffset`, and `nextOffset` from `result.data`. |

Enable Kit's experimental remote functions in the host. Await the live query in a server loader to obtain its first yield and close the server iterator. Pass the SSR seed as `initial`, then connect explicitly in the browser. The server authorizes from the request and bounds every window by its own deadlines. Cumulative windows let the browser recover ordered entries when Kit coalesces pending values. A change in input or scope retires the old observation. [Kit live queries](https://svelte.dev/docs/kit/remote-functions#query.live)

## `temporal-svelte/kit/server`

Use `toTemporalActionResult` in a Kit server action. It returns a successful `OperationEnvelope` or a Kit action failure carrying the normalized error and corresponding HTTP status.

## OIDC-backed sessions

Sign in through your application host and pass its authorization scope to the resource or transport. Use the authorization scope as part of the resource’s `scopeKey`, and change that key on session replacement or logout so protected results from the prior session are retired. The same resources work with a local Temporal server through a host without OIDC.

## Optional payload decoding

To wait for an exact Workflow Run, use `workflowOperations.result` from `sempiternal-web` with `createReadResource`. Pass the resource's `AbortSignal` to `transport.execute(workflowOperations.result, { execution }, { signal })` and include the Run ID and any `followRuns` setting in the resource key. The result carries a terminal status and the recorded closing Event ID.

Use the same read resource pattern with `reconcileReceiptOperation` or a host-enabled `storedReceiptOperations` read. Key a recovery read by its entire receipt so changing the Run, Update ID, or batch job ID retires the previous result.

Pass a scoped decoder from `createHttpCodec` to `createPayloadResource` when the host configures a Codec Server. Keep the original wire value in the view and display the decoded projection separately. Change the decoder configuration ID when changing endpoint or codec settings. Without a decoder, the resource still renders the raw payload and interprets built-in encodings. Codec credentials belong to the host and can be configured independently of OIDC.

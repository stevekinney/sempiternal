# sempiternal-web

`sempiternal-web` lets an application expose a scoped subset of self-hosted Temporal to browser clients. The core defines operation schemas and normalization. Your server owns the official SDK client, authorization, and the operations it installs. Use Node for the server entry point. The browser can use the root, HTTP, and codec entry points.

Install the local archive with `pnpm add ./sempiternal-web-0.1.0.tgz`. Install `sempiternal` for the `sempiternal` command or `sempiternal-mcp` for the standalone STDIO server. The integration fixtures use Node 26.13.1, the Temporal TypeScript SDK 1.26.0, and Temporal Server 1.32.3. [Temporal TypeScript SDK](https://docs.temporal.io/develop/typescript)

## `sempiternal-web`

| Export | Contract |
| --- | --- |
| `Operation`, `OperationDescriptor`, `OperationInput`, `OperationOutput`, `defineOperation` | Define an operation with its input and output schemas, target resolver, authorization action, capability, behavior, idempotency, and invalidations. Derive input and output types directly from the contract. |
| `encodedHistorySchema`, `EncodedHistory`, `replayReportSchema`, `ReplayReport` | Validate an exact-Run encoded History export and interpret replay results from the CLI or an application-owned service. Both schemas are safe to import in a browser. |
| `doctorOperation`, `doctorCheckSchema`, `doctorOutputSchema`, `DoctorInput`, `DoctorCheck`, `DoctorOutput`, `DoctorReport` | Request read-only connection diagnostics for a namespace and interpret connectivity, TLS, authentication, namespace, and codec checks. |
| `projectStatusOperation`, `ProjectStatus` | Read a bounded, timestamped status snapshot for a namespace and selected queues and exact Runs. |
| `incidentCaptureOperation`, `IncidentArtifact` | Capture the status, redacted History, Task Queue, and Worker state of an exact Workflow Run in one JSON artifact. |
| `historyCompareOperation`, `compareIncidentHistories`, `HistoryComparison` | Compare two incident captures through the shared operation or directly in the browser or Node. |
| `operatorRecipeCatalog` | List the built-in recipe IDs, titles, and operation IDs. |
| `operatorRecipes` | Execute bounded diagnosis, start recovery, and reset review through a scoped `OperationTransport`. |
| `workflowExplainOperation`, `WorkflowExplanation` | Explain one exact run with recorded Event IDs, current pending work, and a Task Queue snapshot. |
| `historyCorpusCaptureOperation`, `replayCorpusSchema`, `ReplayCorpus`, `verifyReplayCorpus` | Capture and validate a portable, checksummed replay corpus for ordered exact runs. |
| `resetPlanSchema`, `ResetPlan`, `verifyResetPlan` | Validate and check the integrity of a portable reset plan. |
| `savedViewSchema`, `SavedView` | Validate a portable saved Workflow diagnostic view. |
| `savedViewBundleSchema`, `SavedViewBundle`, `sealSavedViewBundle`, `verifySavedViewBundle` | Validate and checksum a portable project bundle before storing or importing it. |
| `inspectWriteReceiptOperation` | Inspect local preparation or acceptance evidence for an exact Update or batch write. |
| `worktreeDevelopmentStateSchema`, `WorktreeDevelopmentState` | Validate the owner state of a worktree server, Worker, and exact seeded runs. |
| `ApplicationManifest`, `ApplicationManifestDescription`, `defineApplicationManifest`, `applicationManifestOperation` | Declare, discover, and validate optional application contracts using the existing typed Workflow messages. |
| `workerPresence`, `workerPresenceSchema`, `WorkerPresence` | Read or validate the recent poller observation attached to a worker-dependent operation error. |
| `taskQueueDiagnosisOperation`, `TaskQueueDiagnosisInput`, `TaskQueueDiagnosis` | Diagnose queue capacity from a snapshot or a bounded pair of observations, with typed findings and follow-up calls. |
| `taskQueueTelemetryOperation` | Query an installed telemetry adapter for one exact queue, task type, and time window of up to 60 seconds. |
| `workerFleetOperations`, `WorkerFleetDesired`, `WorkerFleetObservation`, `workerFleetObservationSchema` | Prepare and apply a reviewed replica change for the fleet a trusted host resolves from an exact queue. |
| `WorkerFleetPlan`, `workerFleetPlanSchema`, `verifyWorkerFleetPlan`, `workerFleetLifetime` | Inspect the expiring plan and verify its content digest. The host also verifies the signature before dispatch. |
| `schemaOperation`, `describeOperationSchemas`, `operationJsonSchema` | Discover installed operation descriptors and their input and output JSON Schemas through a scoped read, or generate the catalog or one schema from installed contracts locally. |
| `operationCapabilitiesOperation`, `OperationCapability` | Inspect installation, authorization, runtime capability evidence, and review policy for exact proposed calls. |
| `HostOperation`, `serverStateSchema`, `codecStateSchema`, `authStatusSchema` | Validate requests and results for the host's explicitly installed management operations. |
| `OperationTransport`, `RequestOptions`, `ResumableSubscription` | Execute an operation in a scoped transport with an optional abort signal and timeout. A subscription iterates batches from an explicit cursor. |
| `Capability`, `capabilitySchema` | Represent supported stable or preview capabilities, or an unknown, disabled, unsupported, or forbidden capability with its reason. |
| `TemporalOperationError`, `OperationError`, `operationErrorSchema`, `errorCodeSchema`, `canceled` | Read the structured failure from `TemporalOperationError.detail`. Use `canceled` for a superseded or stopped observation. |
| `DispatchOutcome`, `dispatchOutcomeSchema`, `RetryGuidance`, `retryGuidanceSchema` | Distinguish dispatch, rejection, acceptance, completion, and unknown outcomes. Reconcile an ambiguous command with its correlation before retrying. |
| `OperationEnvelope`, `protocolVersion`, `operationRequestSchema`, `successSchema`, `failureSchema`, `operationErrorStatus`, `unwrapOperationEnvelope`, `startReceiptSchema` | Build or validate the versioned wire envelope, map normalized errors to HTTP status, and unwrap a successful response or throw its structured error. Validate the returned data against the operation's output schema. A start's envelope can carry its receipt, which `startReceiptSchema` validates. |
| `ConnectionContext`, `connectionContextSchema`, `ResourceReference`, `resourceReferenceSchema`, `ResolveResourceLink`, `referenceKey` | Identify the server connection and opaque authorization context, parse exact resource references, and build host-owned links or stable resource keys. |
| `WorkflowExecution`, `workflowExecutionSchema`, `WorkflowSelector`, `workflowSelectorSchema`, `workflowChainSchema`, `runIdSchema` | Choose an exact Workflow execution by namespace, Workflow ID, and Run ID, or explicitly select the current run of a Workflow chain. |
| `TaskQueueReference`, `taskQueueReferenceSchema`, `taskTypeSchema`, `queueSectionSchema`, `activityExecutionSchema` | Validate queue identity and task type, queue observation sections, or an exact standalone Activity execution. |
| `TaskQueueSection`, `taskQueueSectionSchema`, `inspectTaskQueueSection`, `readTaskQueueSection` | Validate or project a queue response. Pass a section name to `readTaskQueueSection` to get its matching return type. |
| `VersioningOverride`, `versioningOverrideSchema`, `inspectVersioningOverride` | Read a recorded override as `none`, `auto-upgrade`, a pin, a one-time target, or unknown wire data. |
| `identifierSchema`, `namespaceSchema`, `eventIdSchema`, `pageInput` | Reuse the contract's identifier, namespace, event ID, and opaque pagination fields. |
| `Decimal`, `decimalSchema`, `PreciseTime`, `preciseTimeSchema`, `approximateMilliseconds` | Preserve 64-bit values as decimal strings and precise times as seconds and nanoseconds. Convert to approximate milliseconds for display. |
| `WirePayload`, `payloadSchema`, `WireRecord`, `wireRecordSchema`, `WireValue`, `wireValueSchema` | Validate JSON-safe canonical values and payloads. Payload metadata and bytes use base64 and may contain external storage references. |
| `base64Schema`, `base64ToBytes`, `bytesToBase64` | Validate and convert wire byte strings. |
| `VisibilityCriteria`, `visibilityCriteriaSchema`, `QueryPreset`, `queryPresetSchema`, `QueryPresetStorage`, `serializeQueryPreset`, `parseQueryPreset`, `taskIssuePreset` | Validate namespace and raw Visibility syntax, serialize a versioned user preset, supply host storage, or build the Task Issues preset. |
| `MessageInput`, `messageInputSchema`, `WorkflowMessageContract`, `defineWorkflowMessages`, `ApplicationProjection` | Distinguish application values from encoded payloads, register typed Query, Signal, and Update names and schemas, and project application state from observations. |
| `WorkflowDescription`, `acknowledgementSchema`, `workflowStartedSchema`, `workflowUpdateSchema` | Read canonical Workflow detail, validate a command acknowledgement or its exact started execution, and distinguish accepted and completed Updates. |
| `HistoryEvent`, `historyEventSchema`, `inspectHistoryEventDetails`, `HistoryPage`, `historyPageSchema`, `HistoryIndex`, `HistoryGap` | Read paged exact-run History. Narrow `HistoryEvent.type` to access its single typed `attributes` object. Shared protobuf fields live in `metadata`. Use `inspectHistoryEventDetails` for nested failures, links, callbacks, and version inheritance. An unknown numeric event has `type: 'unknown'` and `attributes: null`. |
| `TemporalFailure`, `temporalFailureSchema`, `inspectFailure` | Inspect one typed failure detail through `info.type`. Follow `cause` independently. `unspecified` represents a failure with no recorded detail variant. |
| `TemporalLink`, `temporalLinkSchema`, `inspectTemporalLink` | Inspect all six recorded link variants. A Workflow event link distinguishes event-ID, request-ID, and unspecified references. Identifiers are available when present on the wire. |
| `TemporalCallback`, `temporalCallbackSchema`, `inspectTemporalCallback` | Inspect recorded Nexus, internal, or Nexus handler callback destinations and their links. Unknown destinations retain their wire observation. |
| `emptyHistory`, `appendHistory`, `recordedRunLineage`, `recordedAttribution` | Create or extend an exact-run History index, then inspect recorded link or attribution evidence. |
| `DiagnosticEvidence`, `observedFailures`, `observedPendingWork`, `observedTaskIssues` | Inspect what recorded events and server observations support, including the event IDs used by a diagnostic selector. |
| `suggestWorkflowReads` | Turn missing, stale, or incomplete exact-run Describe and History observations into finite read suggestions. A fresh, gap-free partial History may carry a cursor. |
| `ReplayMetadata`, `exportEncodedHistory` | Restore a complete, gap-free index to the SDK replay layout, with original protobuf field names and encoded payloads. Include bundle, SDK, and converter metadata. |
| `WorkflowStreamCursor`, `WorkflowStreamFrame`, `createWorkflowStreamSubscription` | Observe an explicitly registered exact run with topic filtering and bounded batches. Persist a cursor after processing its batch. Truncation, drain, and a Continue-as-New successor are explicit frames. |

### Declare application contracts

Use the same `defineWorkflowMessages` contract your application uses for the Worker and client. Supply that contract, the Workflow Start argument tuple schema, and its declared Task Queues and namespace to `defineApplicationManifest`. An optional result schema describes the Workflow return value.

```ts
import {
  approvalRequestSchema,
  approvalStatusSchema,
  approvalWorkflowMessages,
  defineApplicationManifest,
} from 'sempiternal-web';
import { z } from 'zod';

export const applicationManifest = defineApplicationManifest({
  version: 1,
  revision: 'deployment-approval-v1',
  source: 'my-project',
  workflows: [
    {
      namespace: 'default',
      taskQueues: ['approvals'],
      start: z.tuple([approvalRequestSchema]),
      result: approvalStatusSchema,
      contract: approvalWorkflowMessages('deploymentApproval'),
    },
  ],
});
```

Pass `applicationManifest` to `createTemporalOperator`, or include it in the options returned by a trusted CLI or MCP module. Use `transport.execute(applicationManifestOperation, { namespace })` to discover that namespace's declarations. Discovery returns project provenance and JSON Schemas. A manifest describes your project's intended API. It cannot verify what every running Worker has registered.

Declared application arguments are checked against the original Zod schemas before encoding or dispatch. Start checks the requested queue. Exact-run message calls authorize Describe to resolve the Workflow type and validate the named handler. Combined calls validate both argument groups against the requested type. Undeclared Workflow types continue to use the ordinary operation contracts. Explicit wire encoding bypasses manifest validation for that argument group. Result schemas describe application values for consumers, and operation results retain the existing payload format.

### Freeze a replay corpus

Call `transport.execute(historyCorpusCaptureOperation, { namespace, runs })`, passing up to 20 distinct `{ workflowId, runId }` pairs in the order you want to replay. Capture requires a namespace grant and the existing exact-run encoded History export grants. The host supplies replay metadata through `historyExportMetadata`. Pass `source: 'allow-archive'` to permit archived History. Captured entries carry the encoded History and provenance. Unavailable entries record the exact execution and failure code. The combined encoded Histories have a 16 MiB budget.

Save the whole JSON artifact and use `verifyReplayCorpus` to check the scope, exact identifiers, and SHA-256 checksum. The checksum covers the manifest and the Histories with sorted object keys and preserved array order. Use Web Crypto in a secure browser context. The checksum detects accidental alteration. Protect the stored artifact using the access controls appropriate for encoded application payloads.

### Recover operation receipts

Use `reconcileReceiptOperation` with `recoveryReceiptSchema` to inspect an exact Workflow Run, an Update by Run and Update ID, or a batch by namespace and job ID. `RecoveryReceipt` carries only Temporal identities. These reads never resubmit the original mutation.

With `receiptStore` configured, the shared gateway journals exact-Run Workflow Updates and batch starts and stops for the store's owning principal before dispatch. A repeated write with existing evidence returns a reconciliation error. Use `inspectWriteReceiptOperation` with the same identity to see local preparation or acceptance, then call `reconcileReceiptOperation` to read current Temporal evidence. The journal stores an input digest and recovery identity.

### Discover capabilities and read status

Pass up to 20 exact proposed calls to `operationCapabilitiesOperation`. The report checks the registered input schema, caller scope and permission, host capability evidence, and plan policy without dispatching the proposed operations. Use the runtime capability separately from installation and authorization. When authorized, the report reads Temporal System Info for Schedule support and legacy Build ID support. Server advertisements describe implementation support and can coexist with a disabled namespace or denied action. HTTP hosts can provide evidence in `RequestContext.capability`. Trusted CLI and MCP modules can return a `TemporalOperatorOptions.capability` callback.

Pass a namespace, up to four Task Queues, and up to eight exact Runs to `projectStatusOperation`. Each child read uses its own authorization policy and reports its own observation time or error. Connection diagnostics report that host configuration is required when the gateway lacks a doctor handler.

### `storedReceiptOperations`

Use `get` to read an exact stored receipt or `list` to page through receipts for the selected namespace. Both use `storedStartReceiptSchema` and return `StoredStartReceipt` summaries when the host supplies `receiptStore` to `createTemporalOperator`. Set a private directory, exact endpoint partition, and owning principal. Only the matching principal, namespace, and connection scope can read the store.

### Explain a Workflow run

Call `transport.execute(workflowExplainOperation, { execution })` with an exact `WorkflowExecution` reference. `createTemporalOperator` installs the operation for the library, HTTP, CLI, and MCP. The gateway authorizes Explain, Describe, History, and each Task Queue read independently.

Read `events` for selected History transitions and failure or timeout types, and `blocking.work` for pending Workflow Tasks, Activities, child Workflows, Nexus operations, and timers. Describe supplies current Activity attempts. The report cites the Event ID when available and says when the available evidence leaves the blocker unknown. Payloads, failure messages, and raw server observations stay out of the report.

The History sample reads at most four pages of 100 events in forward order. A partial sample identifies the limit, gap, or read failure. Timer findings require a complete sample. Describe, History, and Task Queue observations carry separate receipt times. Backlog is approximate, and recent poller counts describe the queue when sampled. These observations cannot establish historical saturation or prove which application condition a Workflow awaits.

### `approvalOperations`

Use `decide` to record one reviewer's decision on a durable approval request, and `inspect` to read the request's state with an audit trail from History. A Workflow opens the request with `openApproval` from `sempiternal-web/approval/workflow`. `createTemporalOperator` installs both operations, so the CLI and MCP expose them as `approval decide` and `approval inspect`.

`decide` takes `approvalDecideInputSchema`. It records the authenticated principal as the reviewer and sends the Update `approvalMessageNames.decide` with an Update ID from `approvalUpdateId`. That ID joins the caller's command ID to `approvalCommandDigest` of the `ApprovalCommandContent`. Retrying the same command returns the original `ApprovalReceipt`. A refusal reports one of `approvalFailureTypes` in `details.failureType`. `inspect` returns an `ApprovalInspection`, described by `approvalInspectionSchema`, whose audit entries follow `approvalAuditEntrySchema` and `ApprovalAuditEntry`.

Hash an action with `approvalActionDigest` before opening the request, so a decision is bound to the exact operation, target, version and parameters. `approvalWorkflowMessages` declares the protocol's messages for an application manifest, given the Workflow type. The shared protocol exports are `approvalProtocolVersion`, `approvalMessageNames`, `approvalMessages`, `approvalFailureTypes`, `ApprovalFailureType`, `approvalUpdateId`, `approvalCommandId`, `canonicalJson`, `approvalDigestSchema`, `approvalOutcomeSchema`, `approvalActionSchema`, `ApprovalAction`, `approvalActionBindingSchema`, `ApprovalActionBinding`, `approvalRequestSchema`, `ApprovalRequest`, `approvalDecisionSchema`, `ApprovalDecision`, `approvalReceiptSchema`, `ApprovalReceipt`, `approvalStatusSchema`, `ApprovalStatus`, `approvalStateSchema`, `ApprovalState`. The [native approval contract](../../documentation/native-approval-contract.md#approval-protocol) lists the failure types and what each guarantees.

### `workflowObservationOperations`

Use `metadata`, `stackTrace`, and `trace`, or their individual `workflowMetadataOperation`, `workflowStackTraceOperation`, and `workflowTraceOperation` contracts. Metadata and stack require an SDK Worker and preserve its encoded Query result. Trace works from History and records parent, child, and successor edges with their observing Run and Event ID. The trace reports partial History when a bound or inaccessible Run prevents full traversal.

### `reconciliationOperations`

`prepare` reads an existing resource for one requested diff, and `apply` rechecks the digest and live state before changing it. Both use `reconciliationDesiredSchema`, `reconciliationPlanSchema`, `ReconciliationDesired`, `ReconciliationPlan`, and `verifyReconciliationPlan`. Omitted fields are retained. Search Attribute removal, Nexus description removal, and manager clearing use `clear` explicitly.

### `taskQueueVersioningOperations`

Use `compatibility` and `updateCompatibility` for legacy version sets. Each set identifies its `defaultBuildId`. `reachability` inspects one Task Queue and names states such as `open-workflows` and `not-evaluated`. `rules` and `updateRules` return typed assignment and redirect rules and the current Temporal conflict token. `taskQueueVersioningOperationSchema`, `TaskQueueVersioningOperation`, and `TaskQueueVersioningOperationInput` describe the rule-update oneof. These APIs require Temporal's legacy configuration flags.

### `advancedOperations`

`systemInfo` and `searchAttributes` expose connection-scoped native reads with explicit authorization. Both provide named, typed fields alongside raw `observation` data. They are also available individually as `advancedSystemInfoOperation` and `advancedSearchAttributesOperation`.

### Trusted operator extensions

`createTemporalOperator` accepts `extensions` of type `TrustedOperatorExtension` from `sempiternal-web/server`. Provide `manifest` validated by `trustedExtensionManifestSchema` and matching `operations` built by `installOperation`. `TrustedExtensionManifest` identifies the version, revision, namespace, and operation IDs. `extensionListOperation` enumerates installed manifests for an authorized namespace.

### Execute operator recipes

Import `operatorRecipes` from `sempiternal-web` and pass the scoped transport you already use for operations. The host authorizes each underlying operation.

```ts
import { operatorRecipes } from 'sempiternal-web';

const diagnosis = await operatorRecipes.diagnoseStuckRun(transport, execution);
```

- `diagnoseStuckRun(transport, execution)` takes an exact Run reference. It returns `scheduled-task-no-recent-pollers` with the Event ID, Task Queue, and poller count when the evidence supports that assessment. Otherwise it returns `insufficient-evidence`.
- `recoverLostStart(transport, { input, error, receipt })` takes the original start input, its `UNKNOWN_OUTCOME` error with `reconcile-first` guidance, and the original receipt's request ID. Use the same receipt-backed endpoint and scope with the retained receipt directory. The original start must use `conflictPolicy: 'fail'` and `reusePolicy: 'reject-duplicate'`. The recipe describes the Workflow chain, submits the unchanged request, and returns the execution and request ID if both calls confirm the same Run.
- `runTypedWorkflowUpdate(transport, { execution, updateId, message, arguments, decode? }, options?)` validates the arguments with the typed Update message and submits once to the exact Run. After an acceptance or an ambiguous response that carries the original Update ID, it polls for completion using that same ID. It validates successful values against the message's output schema and returns completed failures as a tagged outcome. Supply `decode` for result payloads that require an application decoder or Codec Server. If completion is still pending or the poll fails, use `workflowOperations.pollUpdate` with the original Run and Update ID.
- `inspectEncodedWorkflowInput(transport, { execution, inputIndex }, options?)` reads the start Event on an exact Run and inspects one zero-based input slot. Plain input is interpreted directly from History. Encoded input uses the gateway's configured resolver and `payload.decode` grant. An unavailable decoder yields `unavailable` with the codec error code, Event ID, slot, and recorded encoding when known. `input-not-recorded` identifies a missing slot, and `uninterpretable` identifies output the toolkit cannot interpret. The recipe only reads History and decodes the selected locator.
- `compareReplayBundles(transport, { corpus, baselinePreset, candidatePreset }, options?)` runs two host-approved replay presets over a complete frozen corpus. Both reports must carry the corpus checksum and match its exact Runs in order. A Run is `divergence` when the baseline passes and Temporal reports candidate nondeterminism. Two passes are `compatible`; a replay error or failed baseline is `inconclusive`. Each result includes the exact execution, both statuses, and any SDK replay messages.
- `diagnoseActivityTimeout(transport, { execution, activityId }, options?)` reads up to four History pages. It reports Schedule-to-Start or Start-to-Close when the recorded timeout type and event links support that assessment. A missing or contradictory link produces `insufficient-evidence`.
- `diagnoseRepeatedWorkflowTaskFailures(transport, execution, options?)` reports the exact Run's Workflow status, recorded task failure Event IDs, and pending retry attempt. A single persisted failure plus pending retries is reported separately from multiple recorded task failures.
- `verifyTemporalConnection(transport, namespace, options?)` runs doctor against the host's selected profile. Connectivity, TLS, authentication, namespace access, and codec checks use the host's configuration and return the doctor report.
- `explainWorkflowRuleAvailability(transport, { namespace, triggerError? }, options?)` reads the connected server version and probes Rule administration. A scoped `UNSUPPORTED` rejection from a prior manual trigger can establish that command's availability separately. The recipe issues only read operations.
- `reviewResetPlan(transport, input)` takes an exact source Run, reason, reapply policy, and request ID. It searches up to four pages of 100 reset points for a completed Workflow Task and returns the verified plan, including the Event ID and the affected Run. Applying the plan requires a separate operation.

### Capture an incident

```ts
import { incidentCaptureOperation } from 'sempiternal-web';

const artifact = await transport.execute(incidentCaptureOperation, {
  execution: {
    kind: 'workflow-execution',
    connectionId: transport.context.connectionId,
    namespace,
    workflowId,
    runId,
  },
});
```

`createTemporalOperator` installs `incident.capture` for the Node library, Fetch gateway, CLI, and MCP. The host authorizes capture and each underlying operation independently. Capture requires permission to describe the exact run. The other sections report `captured` or `unavailable` with an error code, so restricted or unsupported reads still leave you with the data you can access.

The artifact keeps Workflow and queue identifiers, status, timestamps, and operational metrics. The History timeline contains event IDs, types, and timestamps. It omits event attributes, payloads, and raw server observations. Worker identities and their statuses describe the Workflow's named Task Queue at capture time. Poller lists cover Workflow and Activity tasks on that queue. Registry results contain up to 100 matching Workers and indicate whether more are available. These reads happen independently, so conditions can change during capture.

Set `includeReplayHistory: true` explicitly to request a separate `replayHistory` section. It requires the normal encoded History permissions, a terminal event, and the host's replay metadata callback. When captured, `replayHistory.data` is an `EncodedHistory` artifact that retains original payloads. Keep captures containing that field private.

### Compare incident Histories

Use `compareIncidentHistories({ left, right })` for an in-process comparison. Parse imported JSON with `historyCompareOperation.input` first. Use `transport.execute(historyCompareOperation, { left, right })` to run through a gateway that grants `temporal.history.compare`. It is a connection-scoped read of the supplied artifacts and makes no Temporal or Codec Server calls. HTTP hosts can set `maxBodyBytes` when accepting larger artifacts.

The comparison aligns up to 25,000 consecutive events by recorded position and ignores event timestamps and envelope metadata. `status` is `match`, `different`, or `unavailable`. A match applies to the captured data in the reported `mode`. Any remaining event after the common prefix is unmatched. Both original execution references appear in the result, and each side of a divergence includes its original Event ID when available.

The `timeline` mode compares event types. The `encoded` mode requires replay History from both captures and also compares their recorded event attributes. It compares wire values and payload bytes, ignoring object key order. It excludes top-level identity, request ID, observed History size, and execution expiration timestamp. A Workflow Start's own Workflow ID and own Run ID fields do not cause a difference between runs. The report includes changed field names and leaves original values in the supplied artifacts.

### `artifactOperations`

Set `artifactStore: { directory }` on `createTemporalOperator` to make artifact transfer available through the shared transport. Use a private directory dedicated to artifact storage. The optional `maximumBytes`, `capacityBytes`, and `retentionMs` settings govern size, storage budget, and expiry. Use a stable host-selected `partition` to separate stores for different endpoints that share a directory. Owners are bound to the authenticated principal, connection, namespace, and partition.

- `begin` reserves the declared UTF-8 JSON byte length for an incident capture or replay corpus and records its SHA-256. It returns an ID for the staged upload.
- `append` takes the next byte offset and up to 64 KiB of canonical base64. An identical repeated range returns the current progress, so a lost response can be retried.
- `finalize` verifies length, SHA-256, artifact schema, and scope before returning an `ArtifactDescriptor`. Use `artifactDescriptorSchema` to validate a descriptor received over a transport.
- `list` returns the caller's finalized descriptors in the namespace. `read` returns one base64 range and a `nextOffset` when more bytes remain. Check the downloaded byte length and SHA-256 before using the artifact.
- `compareIncidents` takes two finalized incident IDs and returns the same report as `history.compare`. The host verifies read permission across both artifacts and authorizes comparison separately.
- `discard` releases storage for an owned draft or finalized artifact.

The default maximum is 32 MiB per artifact, with a 128 MiB store budget and up to 64 entries. Artifacts expire after 24 hours by default. A new upload sweeps expired entries. An upload's ID carries no authority. Encoded History and corpora retain their original payload bytes and should be stored in a directory with the same access restrictions as the underlying History.

### `resetPlanOperations`

Use `discover` to page through recorded Workflow Task boundaries with nearby Event IDs. Use `prepare` to capture a reviewable five-minute plan. Use `apply` with the reviewed digest. Prepare and apply check existing reset and evidence permissions. Apply revalidates the current Run, status, and selected boundary before invoking reset with the original request ID. The recheck cannot eliminate the server-side race. The digest confirms which artifact was reviewed and confers no authority. Reset-point discovery includes a readable `type`, such as `workflow-task-completed`, on the boundary and any neighboring events. An invalid plan input identifies the missing or ineligible Event ID.

### `operationPlanOperations`

Use `prepare` with `{ request: { operation, input }, queryMode? }` for destructive execution actions, batch job start or stop, Schedule deletion or patching, namespace deletion and Search Attribute removal, Workflow rule deletion, Worker Deployment or version deletion, Nexus endpoint deletion, and remote cluster removal. The `OperationPlan` records the exact request, selection semantics, observed target state, expiry, and digest. A Schedule backfill reports the number of candidate matching times. Temporal's overlap and catch-up policies still determine which actions run.

Use `show` with `{ plan }` to validate and display a saved plan through the transport, or use `operationPlanSchema` and `verifyOperationPlan` in-process. Use `apply` with `{ plan, confirm: plan.digest }` after review. The gateway checks the underlying read and command permissions and compares the applicable namespace or cluster identity, version token, and target state before dispatch. Nexus endpoint deletion uses the reviewed version in Temporal's delete request. Other checks observe state before dispatch, so the resource can still change between the calls.

A frozen batch records and authorizes each target. A live query requires a host policy granting the selector at the batch level. Use `batchOperations.describe` to read progress and partial failures after acceptance.

### `savedViewOperations`

Enable saved views with the host's `viewsDirectory`. Use `save` to import or replace a definition, `get` to read or export one, `list` to page names, `delete` to remove a custom definition, and `run` to query a bounded Visibility page. Views are scoped to the connection and namespace. `run` returns the effective query and absolute `asOf` for a relative Start Time filter. Pass that `asOf` with the next cursor. Continuations are bound to the saved definition and resolved time window.

Use `export` with `{ namespace, project, names? }` to seal up to 100 custom definitions into a versioned project bundle of at most 512 KiB. Pass the bundle and destination namespace to `import` to copy absent views and report existing names as skipped. Use `run` with `enrichment: { max: 20 }` to include individually authorized exact-Run Describe results for up to 20 rows on the returned page. The result preserves unavailable observations, the original page, and its continuation.

### `worktreeDevelopmentOperations`

Use `up`, `status`, and `down` with a preset explicitly configured on the host. Starting a preset starts an embedded server, SDK Worker, and seed callback for that worktree. The result carries the scoped address, task queue, namespace, and exact seeded runs.

### `workflowOperations`

| Methods | Use |
| --- | --- |
| `describe`, `search`, `count` | Describe a run or chain with a named execution status and its recorded versioning override, page through Visibility results, or count an explicit filter. Visibility counts include decimal group counts and the encoded values for each group. |
| `result` | Wait for an exact Run's close event and return its Event ID and typed terminal state. Failure and timeout expose named `retryState` values, with `retryStateCode` for native evidence. Successful results and cancellation or termination details remain encoded payloads. `followRuns: true` follows up to 100 authorized Runs through Temporal's recorded successor IDs. An expired wait returns `DEADLINE_EXCEEDED` independently of the Workflow's own `timed-out` state. |
| `history`, `reverseHistory`, `followHistory`, `exportHistory` | Page forward or backward, follow ordered changes with a bounded observation, or export the authorized encoded history. `exportHistory` is installed only when the host supplies `historyExportMetadata`; without it, capability discovery reports it as needing host configuration. |
| `exportDiagnosticHistory` | Export a separately authorized redacted event timeline. Its transformation manifest lists the retained IDs, event types, and timestamps. The timeline can describe an open run and always carries `replayable: false`. |
| `start`, `signalWithStart`, `query`, `signal` | Use `disposition` on start to distinguish `started` from `reused`. Signal-with-start distinguishes `started` from `signaled-existing`. Read application state with `query` and submit a Signal with `signal`. Pass `rejectWhen: 'closed'` or `'not-completed-cleanly'` to apply a Query lifecycle condition. A rejected Query reports `CONFLICT` with the recorded status when available. |
| `update`, `updateWithStart`, `pollUpdate` | Submit or poll an Update. `updateWithStart` returns both `start` and `update` so you can read the start disposition independently. A `completed` observation has one `outcome` with `type: 'success'` and `payloads`, or `type: 'failure'` and `failure`. Admitted and accepted stages have no outcome. Unknown stages carry their numeric `stageCode`. |
| `requestCancellation`, `terminate` | Request Workflow cancellation or terminate a particular run. Read the execution separately for terminal evidence. |
| `prepareReset`, `reset` | Capture a recorded Workflow Task boundary, current Run ID and status, and observed capability and authorization, then revalidate and dispatch a reset. Use the returned exact run for navigation. |

### Operations that need a running worker

`query`, `update`, `updateWithStart`, `pollUpdate`, and the `workflowStreamOperations` set `descriptor.requiresWorker`. A worker polling the Workflow's task queue must answer them during the request. Every other operation, including start, Signal, cancellation, termination, reset, versioning overrides, and reads, needs only the Temporal server.

When one of these times out, a host built with `createTemporalOperator` reads the task queue's pollers within the same deadline and attaches what it saw. Pass the operation error to `workerPresence`, which returns `{ taskQueue, recentPollers, observedAt }` or `undefined`. The count covers workers Temporal reported polling recently. A run pinned to a build needs a worker on that build. With no pollers, a timed-out Query carries `retry: 'do-not-retry'`. A timed-out Update stays `UNKNOWN_OUTCOME` with `retry: 'reconcile-first'`, because Temporal can still deliver it if a worker starts. Check it with `pollUpdate` before sending it again. The diagnosis reads use the caller's own authorization for `describe` and `task-queue.section`. When they are denied, the error stays as it was.

### `workflowControlOperations`

`pause` and `resume` acknowledge a Workflow pause request on an enabled server. `delete` targets an exact execution. `changeVersion` and `changePriority` change or clear their respective Workflow execution options. Pin and one-time overrides require a deployment and build ID. Read `workflowOperations.describe` to observe the current override and confirm when a one-time override clears.

### `workerOperations`

`queueSection` reads a selected task queue section. Use `readTaskQueueSection` to infer the response from the section name.

```ts
const result = await readTaskQueueSection(transport, queue, 'statistics');
if (result.state === 'reported') {
  const backlog = BigInt(result.statistics.approximateBacklogCount);
}
```

The pollers section and `partitions` return arrays. Statistics and configuration distinguish reported from unreported data. A rate of zero represents a configured limit. Routing gives you the current target and an active or inactive ramp. Current and ramp targets can each be unversioned. `changeQueueConfiguration` changes fairness configuration. `list`, `count`, and `describe` read Worker Registry state. List rows and Describe heartbeats carry named statuses. `updateConfiguration` sends a Worker command when supported by the configured server.

### Task Queue diagnosis

Call `transport.execute(taskQueueDiagnosisOperation, { queue })` with a Task Queue reference that includes the connection ID, namespace, and queue name. The default report requires Workflow queue access and gives separate Workflow and Activity observations. Pass `taskType` to select Workflow, Activity, or Nexus. The default is one snapshot. Pass `sampleIntervalMs` from 100 to 10,000 to take two samples. Temporal may cache approximate statistics, so an unchanged pair cannot establish that the backlog is steady.

Each finding cites a zero-based sample and evidence section. Pollers are recent observations, and routing can include a version whose poller metadata is unavailable. A configured limit and active rate limiting are separate findings. Worker Registry inspection is bounded to ten entries, and heartbeat slot counts describe individual Workers at the reported heartbeat time. Unreported and unavailable evidence stays distinguishable from a reported zero. The report's typed follow-ups can be passed to the same transport under the caller's authorization.

`workflowExplainOperation` supplies the exact queue diagnosis input when it identifies a queue. Set `includeQueueDiagnosis: true` on `incidentCaptureOperation` to preserve a snapshot in the artifact. The snapshot has its own observation time. Replayable History remains a separate opt-in.

### `workerFleetOperations`

Use `prepare` with `{ desired: { queue, replicas } }` to read the host-resolved fleet and produce a signed plan that expires after five minutes. Review the current and desired replica counts, then call `apply` with `{ plan, confirm: plan.digest }`. Apply rechecks authorization and the fleet revision before dispatch. An already satisfied plan completes without a mutation.

### `deploymentOperations`

`list`, `describe`, and `describeVersion` inspect deployments and their exact builds, including named version status, drainage observations, and metadata. `describeVersion` gives each queue a `report` that distinguishes unrequested, unreported, and measured statistics. `create`, `createVersion`, `delete`, and `deleteVersion` manage them. `setManager` changes or clears the managing identity. `updateVersionMetadata` upserts or removes payload-valued metadata. `setCurrent` and `setRamping` accept an explicit version or unversioned target. Read the conflict token and current routing from `describe` before writing. Creation, manager changes, and routing writes return a fresh `conflictToken`. Read the resulting state and observe actual routing and drainage before retiring a build.

### `activityOperations`

| Methods | Use |
| --- | --- |
| `start`, `describe`, `result`, `list`, `count` | Start a standalone Activity and observe the exact execution or Visibility results. `start` reports whether the execution was started or reused. `describe` returns named execution status and run state, plus callbacks. Request encoded arguments and outcomes with `includeInput` and `includeOutcome`. Pass its `longPollToken` back to wait for a change on the same run. `result` reports `pending` or `completed`, with a required tagged outcome on completion. `retryState` is separate. |
| `requestCancellation`, `terminate`, `delete`, `pause`, `resume`, `reset`, `updateOptions` | Send a separately authorized operator command to a standalone Activity run. `updateOptions` returns `appliedOptions`. |
| `pauseAttached`, `resumeAttached`, `resetAttached`, `updateAttachedOptions` | Control an Activity attached to an exact Workflow run by its Activity ID. `updateAttachedOptions` returns `appliedOptions`. |
| `heartbeatAttached`, `completeAttached`, `failAttached`, `reportAttachedCancellation` | Report external Activity progress or outcome with an exact identity or a host-authorized opaque task token. |

### `nexusOperations`

`listEndpoints`, `describeEndpoint`, `createEndpoint`, `updateEndpoint`, and `deleteEndpoint` manage endpoint configuration. Endpoint reads and writes return a typed endpoint with a tagged routing target. Pass the endpoint version when modifying it. `attached` inspects a Workflow-attached Nexus operation and its evidence. `start`, `list`, `count`, `describe`, `result`, `cancel`, `terminate`, and `delete` cover separately gated standalone Nexus execution. `start` reports whether the execution was started or reused. `describe` returns execution info and callbacks, and accepts `includeInput`, `includeOutcome`, and the exact run’s `longPollToken`. `result` reports `pending` or `completed`. A successful Nexus outcome contains one payload.

### `scheduleOperations`

`describe`, `matchingTimes`, `list`, and `count` read schedules and bounded matching-time previews. Schedule Describe includes pause state, overlap policy, action allowance, and recent action results. `create`, `update`, and `delete` manage definitions. `patch` submits pause, resume, trigger, or bounded backfill changes. Pass the required `conflictToken` from `describe` to update and observe the definition and linked Workflow runs for applied effects.

### `batchOperations`

`start` submits a bounded batch with authorized explicit or query targets. `list` and `describe` report named batch states, progress, and terminal counts. `describe` distinguishes query targets, exact targets, and omitted target information. `stop` acknowledges a stop request. Read the resulting job and individual targets to confirm which commands took effect.

### `namespaceOperations`

| Methods | Use |
| --- | --- |
| `describe`, `list`, `register`, `update`, `delete` | Inspect or administer namespaces. Listing requires a connection-level grant. |
| `searchAttributeSchema`, `addSearchAttributes`, `removeSearchAttributes`, `indexSearchAttributeSchema` | Inspect namespace or index-wide Search Attributes using named types such as `keyword` and `datetime`, or change the namespace's permitted schema with an operator grant. Unrecognized server types appear as `unknown`. Raw type codes remain in `observation`. |
| `archivedExecutions` | Page through authorized archived Visibility when the cluster and namespace enable it. |
| `rule`, `listRules`, `createRule`, `deleteRule`, `triggerRule` | Read or manage separately gated Workflow Rules with tagged triggers and actions. `listRules` provides `entries` and a continuation `cursor`. The pinned server rejects manual triggering as unsupported. |
| `systemInformation`, `clusterInformation`, `health` | Inspect typed service capabilities and cluster metadata or the configured endpoint’s named gRPC health status. |

### `clusterOperations`

`list` returns paginated cluster membership and reports connection and replication status separately. `connect` adds or updates a remote by its frontend gRPC address, with explicit connection and replication flags. `remove` removes a remote by name. Give these operations connection-level grants. The server discovers the peer's identity and checks its replication metadata before accepting a connection. Treat a supplied peer address as a network destination that the host must authorize. [Temporal Server operator implementation](https://github.com/temporalio/temporal/blob/v1.32.2/service/frontend/operator_handler.go#L557)

Temporal Server 1.32.2 can return a repeating cluster cursor with SQLite persistence. The gateway returns `INVALID_RESPONSE` when the cursor repeats. Use the default page size or a page size larger than the expected membership on that server. [SQLite cluster metadata query](https://github.com/temporalio/temporal/blob/v1.32.2/common/persistence/sql/sqlplugin/sqlite/cluster_metadata.go#L17)

### `workflowStreamOperations`

`offset` queries the registered protocol's latest offset. `poll` uses a bounded, resumable SDK Update poll. Prefer `createWorkflowStreamSubscription` to manage cursor scope, topics, and demand-driven batch iteration.

### `hostOperations`

| Method | Use |
| --- | --- |
| `serverStart`, `serverStatus`, `serverStop` | Manage the embedded Temporal server attached to a host-owned preset. |
| `codecStart`, `codecStatus`, `codecStop` | Manage a Codec Server configured by a host-owned preset. |
| `authLogin`, `authStatus`, `authLogout` | Begin an authorized OIDC sign-in, inspect session status, or clear the session associated with a preset. |
| `devUp`, `devStatus`, `devDown` | Start, inspect, or stop an approved worktree development preset. |
| `historyReplay` | Run a named replay job and return the shared replay report. |

## `sempiternal-web/http`

| Export | Contract |
| --- | --- |
| `createHttpTransport`, `HttpTransportOptions` | Bind an application endpoint to an explicit connection and authorization context. The options accept injected `fetch`, request headers, credential mode, and a timeout cap. Supports `execute(operation, input, { signal, timeoutMs })`. If the client's own deadline elapses first on an operation with `requiresWorker`, the error carries `retry: 'unknown'` because the server's worker diagnosis never arrived. |
| `readJson` | Read strict UTF-8 JSON from a Fetch request or response under a byte limit. |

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
  return createHttpTransport({ endpoint, context }).execute(
    workflowOperations.search,
    { criteria, cursor },
    { signal },
  );
}
```

## `sempiternal-web/codecs`

| Export | Contract |
| --- | --- |
| `PayloadSource`, `CodecContext`, `CodecProvenance`, `PayloadDecoder` | Describe the resource and field path of the original payload, its authorization and namespace, and the decoder's configuration and mode. |
| `createHttpCodec` | Configure a trusted codec endpoint with its own credentials, headers, time and size bounds, and scope. |
| `Interpreter`, `PayloadInterpretation`, `interpretPayload` | Interpret authorized bytes as a known value, absent payload, unknown encoding, or malformed value. Add an encoding-specific interpreter when needed. |
| `PayloadProjection`, `projectPayload` | Keep the original wire value and attach an optional separate decoded value and interpretation. |

### `payloadOperations`

`decode` requests a scoped server projection. `download` explicitly fetches an external payload reference after host authorization. Rendering or decoding a stored reference leaves the external object untouched.

## `sempiternal-web/approval/workflow`

Import this entry point only from Workflow code. It depends on `@temporalio/workflow`, an optional peer dependency, and `zod`.

| Export | Contract |
| --- | --- |
| `openApproval` | Register the approval state Query and decide Update for one request, and return an `ApprovalController`. The controller exposes the current `state`, a `settled` promise, `revise(next)` for a new revision and `withdraw(reason)`. A timer expires the request at `expiresAt`, and Workflow cancellation closes it. |
| `ApprovalSettlement` | How the request settled: `decided` with its receipt, `expired`, or `canceled` with a reason and whether the Workflow itself was canceled. |
| `approvalProtocolVersion`, `approvalMessageNames`, `approvalMessages`, `approvalFailureTypes`, `ApprovalFailureType`, `approvalUpdateId`, `approvalCommandId`, `canonicalJson`, `approvalDigestSchema`, `approvalOutcomeSchema`, `approvalActionSchema`, `ApprovalAction`, `approvalActionBindingSchema`, `ApprovalActionBinding`, `approvalRequestSchema`, `ApprovalRequest`, `approvalDecisionSchema`, `ApprovalDecision`, `approvalReceiptSchema`, `ApprovalReceipt`, `approvalStatusSchema`, `ApprovalStatus`, `approvalStateSchema`, `ApprovalState` | The shared protocol, also exported from `sempiternal-web`. |

## `sempiternal-web/server`

| Export | Contract |
| --- | --- |
| `connectTemporal`, `TemporalConnection`, `scopedCall` | Create and close a Node SDK connection, use its service client, and propagate one operation's deadline and cancellation signal. |
| `lazyTemporalConnection`, `connectTemporalConnection` | Create a lazy or connected Node SDK `Connection` that also works over TLS to an IP-literal address on Node.js 26. Node.js 26 rejects an IP address as the TLS ServerName, so these connections send the reserved name `ip-address.invalid` and verify the certificate against the IP address. Other connections pass to the SDK unchanged. |
| `Access`, `AuthorizationCheck`, `RequestContext`, `createAuthorizationScopes` | Derive the trusted principal, grant or deny actions against resource references, and create or revoke opaque session scope identifiers. |
| `createSessionRefresh` | Coalesce a host-supplied refresh callback per session. Use `current`, `replace`, `refresh`, and `logout` to own the state and invalidate previous sessions with `onReplace`. |
| `installApprovalOperations`, `ApprovalOperationOptions`, `ApproverCheck` | Install `approval.decide` and `approval.inspect` over an executor. `createTemporalOperator` does so with its `approvals` option, whose `approvers(check)` callback can refuse a principal before dispatch. |
| `approvalAuditFromHistory`, `createApprovalPayloadDecoder`, `ApprovalPayloadDecoder` | Project approval audit entries from one Run's History events, decoding payloads through a data converter's codecs and payload converter. |
| `createCustomerOperationRouter`, `CustomerOperationRouter`, `CustomerOperationRegistration`, `CustomerOperationBinding`, `CustomerOperationRequest`, `CustomerOperationWorkflowInput`, `CustomerOperationReceipt`, `CustomerOperationStart`, `CustomerOperationResult`, `CustomerOperationCancellation` | Start, wait for and cancel registered operations on a customer's Task Queues, naming each Workflow before it starts, with a stable identity for repeats and results scoped to one Run. Choosing a queue grants no access. Needs no Worker runtime. [Customer operation routing](../../documentation/native-temporal-adapter.md#route-operations-to-customer-workers) |
| `installWorkerDiagnosis` | Wrap installed operations so that each one with `requiresWorker` reports the task queue's recent pollers when it times out. It holds back up to a quarter of the deadline, at most 2 seconds, for the diagnosis. `createTemporalOperator` applies it. |
| `TaskQueueTelemetry` | Supply optional named, timestamped, per-queue metrics through the `taskQueueTelemetry` option of `createTemporalOperator`. |
| `WorkerFleetAdapter` | Resolve an exact queue to a host-owned fleet and atomically apply a reviewed replica count. Enable with `createTemporalOperator`'s `workerFleet` option. |
| `installOperation`, `InstalledOperation`, `CallContext`, `OperationAudit` | Install one explicit handler with access to request context, deadline, cancellation, and dispatch tracking. Emit structured host audit events. |
| `TrustedOperatorExtension` | Pair a versioned manifest with the installed handlers for its declared namespace. Pass extensions explicitly to `createTemporalOperator`. |
| `HandlerOptions`, `operationTimeout` | Configure executor audit hooks, observe the operation’s dispatch boundary through `onDispatch`, and compute the effective deadline budget under caller and host limits. |
| `OperationExecutor`, `createOperationExecutor`, `createHttpHandler` | Create an allowlist and authenticate each Fetch request before authorization and schema-validated dispatch. Supply a trusted origin and optional body limit and error callback. |
| `resolveOperatorConnection`, `OperatorConnectionOverrides`, `OperatorConnectionConfiguration` | Resolve a trusted named connection profile and explicit overrides using the same precedence and credential checks as CLI and MCP. |
| `readOperatorTls` | Load the client certificate, key, and optional CA from a resolved profile as Temporal SDK TLS options. Pass those options to `connectTemporal` and `diagnoseTemporalConnection`. |
| `withConfiguredTemporalOperator`, `ConfiguredTemporalOperator`, `ConfiguredTemporalOperatorOptions` | Open a profile-backed operator session with scoped authorization, credential refresh, receipts, and host lifecycle management. The callback receives the installed operation contracts and executor. |
| `readOperatorToken`, `configuredOperatorCodec` | Load a credential from a resolved connection profile and configure its optional HTTP Payload Codec. |
| `defaultOperatorDirectory` | Locate the toolkit's per-user configuration directory, where connection profiles live by default: Application Support on macOS, `APPDATA` on Windows, and `XDG_CONFIG_HOME` (or `~/.config`) elsewhere. |
| `readLocalFile`, `readText` | Read bounded local regular-file or stream input for a host adapter. Both helpers require an explicit byte limit. |
| `defaultReceiptDirectory`, `runWithStartReceipt`, `startReceiptSchema`, `OperatorEnvelope` | Locate the default private receipt store, journal a Workflow start around an authorized invocation, and validate its receipt envelope. |
| `diagnoseTemporalConnection`, `DoctorConnectionOptions` | Run Node diagnostics against a trusted endpoint, optionally using a host-supplied credential callback and Codec Server. |
| `installHostOperations`, `forwardHostOperations`, `HostOperationHandlers` | Install only explicitly supplied host operation handlers. Forward an allowlist through an authenticated transport when a separate process owns the resources. Authorize connection-scoped calls before dispatch. |
| `startWorktreeDevelopment`, `controlWorktreeDevelopment`, `WorktreeDevelopmentOptions` | Own a worktree-scoped server and Worker, seed real executions, and manage the owner through a private local socket. |
| `createLocalOperatorHost`, `LocalOperatorHostOptions` | Own named embedded servers, Codec Servers, local OIDC sessions, replay jobs, and development worktrees. Pass the returned host to `createTemporalOperator` and close or asynchronously dispose it at shutdown. |
| `beginOperatorOIDCLogin`, `inspectOperatorOIDCSession`, `clearOperatorOIDCSession`, `OperatorOIDCLoginOptions`, `OperatorOIDCSessionStatus` | Start a configured loopback OIDC flow, inspect a session's public identity and expiry, and clear a local session under its lock. The login call returns the authorization URL and a completion promise. |
| `operatorToolName`, `operatorToolDescription` | Derive consistent agent tool names and descriptions for installed operations, including any Worker requirement. |
| `createTemporalOperator`, `TemporalOperatorOptions` | Build `{ operations, executor }` from a configured SDK `Client`. Pass an operator identity and optional application manifest, Data Converter, replay metadata, Activity token authorization, payload resolver and decoder, exact-run Workflow Stream registration, execution hooks, a trusted `doctor` callback, and optional host management. Each installation exposes its descriptor and Zod input and output schemas. Set `execution.planOnly` to the IDs of commands that require a verified plan, such as `['schedule.delete', 'workflow.reset']`. Direct calls return `FORBIDDEN` before dispatch. Plan apply still checks authorization and reviewed state. Invalid policy IDs fail during assembly. |
| `createWorkflowOperations`, `createWorkflowControlOperations` | Install Workflow read, message, history, reset, and control adapters for a configured SDK connection. Supply the operator identity and converter or export metadata where the adapter accepts them. |
| `createWorkerOperations`, `createActivityOperations`, `ActivityAdapterOptions` | Install Worker, queue, deployment, and Activity adapters. Supply a trusted Activity token authorization callback when enabling token commands. |
| `createNexusOperations`, `createAdministrationOperations` | Install Nexus endpoint and execution operations or the namespace, rule, Schedule, and batch operations. |
| `createWorkflowStreamOperations` | Install the optional stream operations with a host callback that selects the SDK client for the registered exact run. |
| `createServerPayloadDecoder`, `createPayloadOperations` | Use the host's SDK converter or install authorized server decoding and explicit external-download operations with limits. |
| `CodecServerOptions`, `CodecServerTransform`, `CodecServerContext`, `createCodecServerHandler`, `startCodecServer` | Serve `/encode` and `/decode` with an SDK `PayloadCodec` or custom wire transforms. Set explicit allowed browser origins and optional authorization, then mount the Fetch handler or bind a loopback HTTP server. |
| `ConfiguredCodecServerOptions`, `RunningCodecServer`, `startConfiguredCodecServer` | Start a loopback Codec Server from a private 32-byte AES key file or a trusted module. Set optional `port` and `allowedOrigins`. The server exposes `address`, `close()`, and asynchronous disposal. |
| `createRemotePayloadCodec` | Adapt the encode and decode methods of a configured HTTP codec to a TypeScript SDK `PayloadCodec`. |
| `normalizeMessage`, `time` | Normalize a known protobuf message to a wire record or parse a precise timestamp value. Numeric enum values remain inspectable. |

Configure a server preset on the trusted Node host with `createLocalOperatorHost({ servers: { development: { options: { configuration: './temporal.config.yaml' } } } })`. The preset can take its namespaces from the YAML. Add explicit `namespaces` to the preset to override them. The browser sends `{ preset: 'development' }` to `hostOperations.serverStart` through the authorized operation transport. The server process uses the host's configuration and working directory. [Host-managed commands](../../cli/README.md#host-managed-commands)

Use the executor with `createHttpHandler` and supply your host's authentication and authorization policy. Mount `createMcpHttpHandler` from `sempiternal-mcp` at `/mcp` to expose the same authorized operations to remote MCP clients. [MCP gateway setup](../mcp/README.md#streamable-http) The same registry backs the installed `sempiternal` command and STDIO MCP. Use `sempiternal --help` for options and `sempiternal schema` for the operation catalog. A trusted `--module` default export receives `{ client, namespace, scope, identity }` and returns `TemporalOperatorOptions` or a promise for those options. See the [operator command examples](../../cli/README.md#shared-operator-commands).

For `doctor`, bind the diagnostic callback to the authorized connection's configuration. Its public input supplies the namespace, and the host supplies credentials and network destinations. For host management, configure named presets and grant access using the operation's authorization action. Treat replay inputs, executable paths, and credential locations as host configuration. Use a separate controller or authorization callback when different users own different presets.

### Native Activity observations

Use `createNativeSemanticProducer` in a Node Worker or Activity host. Capture is disabled by default. Pass `capture: 'metadata'` and a synchronous `accept` callback to opt in. Supply registered operation names and opaque identifiers, and keep application inputs, outputs, and secrets out of those fields.

Call `nativeSemanticActivityIdentity` with the configured connection ID and the SDK Activity context to correlate the Workflow execution, operation, and attempt. Activities without a Workflow execution return no identity. Call `observe` with a `NativeSemanticObservation` to report model, tool, approval, or artifact metadata. The callback receives a validated `SemanticEvent`. Check the `SemanticCaptureResult` for disabled capture, invalid metadata, or a dropped event.

Use `nativeSemanticModelDispatchIdentity` to derive per-call operation and attempt IDs and a physical dispatch ID from the Activity context. Supply a stable opaque call key and a fresh key for each provider request. To report a call again after a restart, save the event that `accept` receives with the provider receipt, and pass that saved event to the new process's transport. Calling `observe` again from another producer uses a new `streamId`, so a receiver counts it as a second call.

#### Funding source and execution location

A revision 2 producer also reports, for model calls, what funded the call, which account it used, where it says it ran, how each token count was measured, and any charge, modeled price, quota and evidence. Pass the revisions your receiver reads as `receiverVersions`, along with `onDowngrade` and `onLoss`. `observe` then takes a `NativeSemanticObservationV2`, and `accept` receives a `SemanticEvent` or a `SemanticEventV2`. When the receiver reads neither revision, nothing is sent: `observe` returns the `SemanticProducerLoss` reason, and `onLoss` receives it with a count. A producer with neither a receiver list nor `onDowngrade` is a revision 1 producer: its types refuse a revision 2 model observation, and untyped callers lose every revision 2 field without a report.

A receiver that reads only revision 1 still gets the provider, model, outcome and any provider-reported input and output counts. See [revision 2 observations](../../documentation/native-temporal-sdk-extension.md#report-funding-source-and-execution-location) for version selection, the fields a revision 1 receiver cannot learn, and what happens when a receiver rolls back.

Provider, model, operation and tool names are free text. Supply opaque, registered labels, never account email addresses or application content.

### Export native observations

Create a Worker-side `createNativeSemanticTransport` with an HTTPS endpoint and a bearer credential issued for the producer. Pass its synchronous `accept` callback to the producer, then call `flush` from the Worker host to send one bounded batch. Keep the exporter and its credentials outside Workflow code. The receiver should acknowledge events only after durable acceptance.

Monitor the transport's `SemanticTransportLoss` notifications for invalid or oversize observations, a full queue, a rejected batch, or exhausted retries. One batch holds events of one revision, and a rejected batch is dropped rather than kept. The queue lives in Worker memory. The transport retries the same request body and event IDs if the acknowledgement is lost. Events still queued when the process is killed or exits are lost, and nothing can report that loss. See [what the queue can lose](../../documentation/native-temporal-sdk-extension.md#what-the-queue-can-lose).

### Optional capacity adapters

`TaskQueueTelemetry` receives the exact queue, task type, time window, and call context. Return a source and observation time within that window, plus any measured values for schedule-to-start latency, slots, CPU, memory, Activity execution, and downstream latency. Ratios run from 0 to 1 and latencies use milliseconds. Return `undefined` when the source has no observation. Optional `limits` let the report compare measurements with your own targets. Read authorization applies independently to the telemetry operation.

`WorkerFleetAdapter` receives the exact queue and call context. Keep its `planSigningKey` in host-owned secret storage and supply the same minimum 32-byte key in every process that prepares or applies plans for the same installation. The host resolves the fleet identity and revision through `read`. Use fleet identities unique across targets that share a signing key. The adapter's `apply` must compare the fleet identity and revision and update replicas atomically. Revisions must change with each update and never repeat. Call `workerFleetOperations.prepare`, review the returned plan, then call `workerFleetOperations.apply` with the exact plan and its digest as `confirm`. The gateway independently authorizes each operation and rejects changed, expired, or invalidly signed plans. Temporal handles task routing. The adapter manages infrastructure outside Temporal and is installed only by explicit host configuration.

## `sempiternal-web/server/replay`

Pass the saved corpus and SDK replay options to `replayCorpus` to verify the artifact and replay all exact runs in order. The report includes the verified `corpusSha256`. An invalid or incomplete corpus fails before replay. Configure `createLocalOperatorHost` with a named replay preset that loads an approved artifact and candidate bundle to make it available through `hostOperations.historyReplay`. CI can use the same corpus and SDK options without a Temporal connection. Encoded references preserve their original storage locations and still depend on the configured resolver.

Call `replayHistories` with inputs and SDK options. It accepts an iterable or async iterable of `ReplayInput` records, each with a `name` and an encoded `history`. It runs one SDK replay Worker and returns a `ReplayReport`. Install the matching `@temporalio/worker` version. Supply the candidate Workflow bundle and any required Data Converter and interceptors through SDK replay options.

## `sempiternal-web/server/worker`

An opt-in Node entry that hosts approved Activities in your own process under version 1 of the [Worker contract](https://www.npmjs.com/package/@lostgradient/backchannel). Install the matching `@temporalio/worker` version, an optional peer dependency. This entry loads it on import, while the replay and worktree development helpers load it only when called. Workflow and browser code must not import it. [Host customer-managed Activities](../../documentation/native-temporal-adapter.md#host-customer-managed-activities) describes the lifecycle. [Worker conformance](../../documentation/native-temporal-adapter.md#worker-conformance) says which guarantees come from this entry and which from your receiver. [Versions, turning off and rolling back](../../documentation/native-temporal-adapter.md#versions-turning-off-and-rolling-back) gives the exact contract and SDK versions and the way back to 0.2.4.

| Export | Contract |
| --- | --- |
| `createTemporalWorkerAdapter`, `TemporalWorkerAdapterOptions` | Build an adapter from a `NativeConnection` you own, one Namespace and Task Queue, a fixed principal and scope, opaque installation, binding and Worker identifiers, a deployment build, a concurrency claim, a required `shutdownGraceTime`, an enrollment and a local capability resolver. |
| `TemporalWorkerAdapter` | The contract's `WorkerEngineAdapter` plus `startWorker`, `stopWorker`, `localPermission`, `status` and `untilStopped`. `start` runs only an Activity task this Worker polled. |
| `TemporalWorkerEnrollment` | Your `register`, `heartbeat` and `readSnapshot` calls against the receiver. |
| `TemporalWorkerCapabilities` | The resolver's result: local Activity functions, declared capabilities and public connection summaries. |
| `currentWorkerAttempt`, `TemporalWorkerAttempt` | Inside an Activity, read the stable `operationId`, the Namespace, Workflow ID, Run ID, Activity name and attempt number, the cancellation `signal` and `currentAuthority`. Returns `undefined` outside an attempt this adapter started. |
| `TemporalWorkerStatus`, `TemporalWorkerStopReason` | The Worker state, its running Activity count, its registration and why it stopped. |
| `TemporalWorkerError`, `TemporalWorkerErrorCode` | A failure with a stable code. Its message never repeats an input value. |
| `createCustomerActivityGuard` | Inside an attempt, [authorize each provider call](../../documentation/native-temporal-adapter.md#authorize-each-provider-call) before resolving its credential, make at most one per attempt, and report an unknown outcome once a request may have been sent. |
| `CustomerActivityVerifier`, `CustomerActivityVerification`, `CustomerActivityVerdict`, `CustomerActivityBinding`, `CustomerActivityVerifierRefusal` | Your policy check: what it is asked, and the binding recorded at admission or the fixed refusal it answers. |
| `CustomerConnectionResolver`, `CustomerConnectionRequest` | Your lookup of the local credential for a connection at one revision. |
| `CustomerProviderRejection` | Throw it from `send` when the provider did not perform the request. It carries only a `retryable` flag. |
| `customerActivityFailureTypes` | The guard's `ApplicationFailure` types. A refusal carries its fixed reason in `details`. |

## `sempiternal-web/testing`

`createFakeTransport` creates a deterministic `OperationTransport` with an explicit scope and a scriptable handler. It records `FakeCall` entries containing the operation ID, validated input, and request options such as an abort signal or timeout.

## `sempiternal-web/testing/server`

Call `startTemporalServer` with namespaces and optional settings. It launches a real, disposable Temporal Server from a Node test and waits for namespace readiness. Use an available port and temporary SQLite database by default. Supply `database` to reuse a SQLite file across starts, or `persistenceConfig` for external persistence. The launcher picks up the installed native package for macOS or Linux on arm64 or x64. Select a custom build through `serverExecutable` or `TEMPORAL_NATIVE_EXECUTABLE`, or put `temporal-server` on your PATH.

```ts
import { startTemporalServer } from 'sempiternal-web/testing/server';

await using server = await startTemporalServer(['orders'], {
  async seed({ client }) {
    await client.workflow.start('orderWorkflow', {
      workflowId: 'order-42',
      taskQueue: 'orders',
    });
  },
});

// Connect your SDK Worker and test client to server.address.
```

Pass the same [server configuration](../../cli/README.md#use-an-external-persistence-store) used by `sempiternal server start` as a YAML path, file URL, or typed `TemporalServerConfiguration` object.

```ts
await using fromFile = await startTemporalServer({
  configuration: './temporal.config.yaml',
});

await using fromObject = await startTemporalServer({
  configuration: {
    namespaces: ['orders'],
    database: './orders.sqlite',
  },
});
```

The harness reads only the configuration you pass. Relative paths resolve from the process working directory, as they do for the CLI. Unspecified ports and storage retain the harness defaults of an available port and temporary SQLite. Pass explicit namespaces as the first argument and direct `TemporalServerOptions` to override their corresponding configuration settings.

`TemporalServerOptions` also accepts a specific port, cluster metadata, JWT and archival settings, and dynamic configuration. The optional `seed` receives a `TemporalServerSeedContext` with the address, provisioned namespaces, and an SDK client scoped to the first namespace for the duration of the callback. Pass SDK connection options such as an API key through `seedConnection` when seeding an authenticated server. The returned `TemporalServer` exposes `address`, `namespaces`, `close()`, and asynchronous disposal. It also exposes `codecUrl` when it starts an accompanying Codec Server. The native server serves no UI; the CLI launches the Temporal UI application next to it. Closing the server releases those resources.

Call `spawnNativeTemporalServer` with a `NativeTemporalServerConfiguration` (use `nativeServerConfiguration` to drop the Temporal UI settings from a prepared configuration) and an optional executable path to get the native child process with pipes. It writes the configuration to stdin and leaves the pipe open. Read the readiness line from stdout and close stdin to request graceful shutdown. The adapter owns pipe consumption and child process error handling.

Use `resolveServerConfiguration` when implementing a launcher that should follow the CLI's flag, environment, and project file precedence. It accepts a flags object and optional environment and working directory overrides. Use `startTemporalServer` with its explicit `configuration` option when a test should control which file or object it reads.

Pass the resolved settings and the adapter's default port, namespaces, and optional SQLite path to `prepareTemporalServer`. It returns native launch settings, an optional Codec Server URL, and a `close()` function for the resources it prepares. Call `close()` after the native process exits or if startup fails.

## Mutual TLS gateways

Configure the Temporal gRPC connection on the Node host with `connectTemporal({ address, tls })`. Pass the SDK client certificate pair and optional server CA and name directly, or load them from a shared connection profile with `resolveOperatorConnection` and `readOperatorTls`. Pass the same TLS options to `diagnoseTemporalConnection` for the gateway’s doctor operation. The HTTP transport carries operation inputs and results for browser clients. The host keeps the Temporal certificate and key.

## OIDC-backed hosts

Your host signs users in and owns its OIDC session and cookie. Use `createHttpHandler` to derive the trusted principal and authorization scope from that session. If Temporal requires a bearer token, supply the current access token through the server-side SDK connection options accepted by `connectTemporal`. Use `createSessionRefresh` to coalesce refresh calls and `createAuthorizationScopes` to revoke the previous scope on session replacement or logout. The [OIDC session contract fixture](../../fixtures/oidc/session.contract.test.ts) exercises that lifecycle with an issuer.

## Host a Codec Server

Pass the same SDK `PayloadCodec` your Workers use, or supply application-owned `encode` and `decode` callbacks for the wire envelope. The standalone listener binds to loopback and can run while Temporal is running.

```ts
import { startCodecServer } from 'sempiternal-web/server';

await using server = await startCodecServer({
  codec: applicationPayloadCodec,
  allowedOrigins: ['http://127.0.0.1:8233'],
});
console.log(server.address);
```

Use `createCodecServerHandler` to mount the service in your own HTTP host. Supply an `authorize` callback when the host should check caller credentials and scope. Its namespace header is caller input, so resolve authority using your own policy. Use `createHttpCodec` with `createRemotePayloadCodec` to use the HTTP endpoint from a TypeScript SDK client or Worker. These helpers handle inline payloads. External payloads use the separate explicit download contract.

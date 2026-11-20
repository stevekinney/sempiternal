# temporal-gateway

`temporal-gateway` lets an application expose a scoped subset of self-hosted Temporal to browser clients. The core defines operation schemas and normalization. Your server owns the official SDK client, authorization, and the operations it installs. Use Node for the server entry point. The browser can use the root, HTTP, and codec entry points.

Install the local archive with `pnpm add ./temporal-gateway-0.1.0.tgz`. The integration fixtures use Node 22.23.2, the Temporal TypeScript SDK 1.26.0, and Temporal Server 1.32.2. [Temporal TypeScript SDK](https://docs.temporal.io/develop/typescript)

## `temporal-gateway`

| Export | Contract |
| --- | --- |
| `Operation`, `OperationDescriptor`, `OperationInput`, `OperationOutput`, `defineOperation` | Define an operation with its input and output schemas, target resolver, authorization action, capability, behavior, idempotency, and invalidations. Derive input and output types directly from the contract. |
| `OperationTransport`, `RequestOptions`, `ResumableSubscription` | Execute an operation in a scoped transport with an optional abort signal and timeout. A subscription iterates batches from an explicit cursor. |
| `Capability`, `capabilitySchema` | Represent supported stable or preview capabilities, or an unknown, disabled, unsupported, or forbidden capability with its reason. |
| `TemporalOperationError`, `OperationError`, `operationErrorSchema`, `errorCodeSchema`, `canceled` | Read the structured failure from `TemporalOperationError.detail`. Use `canceled` for a superseded or stopped observation. |
| `DispatchOutcome`, `dispatchOutcomeSchema`, `RetryGuidance`, `retryGuidanceSchema` | Distinguish dispatch, rejection, acceptance, completion, and unknown outcomes. Reconcile an ambiguous command with its correlation before retrying. |
| `OperationEnvelope`, `protocolVersion`, `operationRequestSchema`, `successSchema`, `failureSchema`, `operationErrorStatus`, `unwrapOperationEnvelope` | Build or validate the versioned wire envelope, map normalized errors to HTTP status, and unwrap a successful response or throw its structured error. Validate the returned data against the operation's output schema. |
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

### `workflowOperations`

| Methods | Use |
| --- | --- |
| `describe`, `search`, `count` | Describe a run or chain with a named execution status and its recorded versioning override, page through Visibility results, or count an explicit filter. Visibility counts include decimal group counts and the encoded values for each group. |
| `history`, `reverseHistory`, `followHistory`, `exportHistory` | Page forward or backward, follow ordered changes with a bounded observation, or export the authorized encoded history. |
| `exportDiagnosticHistory` | Export a separately authorized redacted event timeline. Its transformation manifest lists the retained IDs, event types, and timestamps. The timeline can describe an open run and always carries `replayable: false`. |
| `start`, `signalWithStart`, `query`, `signal` | Use `disposition` on start to distinguish `started` from `reused`. Signal-with-start distinguishes `started` from `signaled-existing`. Read application state with `query` and submit a Signal with `signal`. Pass `rejectWhen: 'closed'` or `'not-completed-cleanly'` to apply a Query lifecycle condition. A rejected Query reports `CONFLICT` with the recorded status when available. |
| `update`, `updateWithStart`, `pollUpdate` | Submit or poll an Update. `updateWithStart` returns both `start` and `update` so you can read the start disposition independently. A `completed` observation has one `outcome` with `type: 'success'` and `payloads`, or `type: 'failure'` and `failure`. Admitted and accepted stages have no outcome. Unknown stages carry their numeric `stageCode`. |
| `requestCancellation`, `terminate` | Request Workflow cancellation or terminate a particular run. Read the execution separately for terminal evidence. |
| `prepareReset`, `reset` | Capture a recorded Workflow Task boundary, current Run ID and status, and observed capability and authorization, then revalidate and dispatch a reset. Use the returned exact run for navigation. |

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
| `searchAttributeSchema`, `addSearchAttributes`, `removeSearchAttributes`, `indexSearchAttributeSchema` | Inspect namespace or index-wide Search Attributes, or change the namespace's permitted schema with an operator grant. |
| `archivedExecutions` | Page through authorized archived Visibility when the cluster and namespace enable it. |
| `rule`, `listRules`, `createRule`, `deleteRule`, `triggerRule` | Read or manage separately gated Workflow Rules with tagged triggers and actions. `listRules` provides `entries` and a continuation `cursor`. The pinned server rejects manual triggering as unsupported. |
| `systemInformation`, `clusterInformation`, `health` | Inspect typed service capabilities and cluster metadata or the configured endpoint’s named gRPC health status. |

### `workflowStreamOperations`

`offset` queries the registered protocol's latest offset. `poll` uses a bounded, resumable SDK Update poll. Prefer `createWorkflowStreamSubscription` to manage cursor scope, topics, and demand-driven batch iteration.

## `temporal-gateway/http`

| Export | Contract |
| --- | --- |
| `createHttpTransport`, `HttpTransportOptions` | Bind an application endpoint to an explicit connection and authorization context. The options accept injected `fetch`, request headers, credential mode, and a timeout cap. Supports `execute(operation, input, { signal, timeoutMs })`. |
| `readJson` | Read strict UTF-8 JSON from a Fetch request or response under a byte limit. |

```ts
import { workflowOperations } from 'temporal-gateway';
import type { ConnectionContext, VisibilityCriteria } from 'temporal-gateway';
import { createHttpTransport } from 'temporal-gateway/http';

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

## `temporal-gateway/codecs`

| Export | Contract |
| --- | --- |
| `PayloadSource`, `CodecContext`, `CodecProvenance`, `PayloadDecoder` | Describe the resource and field path of the original payload, its authorization and namespace, and the decoder's configuration and mode. |
| `createHttpCodec` | Configure a trusted codec endpoint with its own credentials, headers, time and size bounds, and scope. |
| `Interpreter`, `PayloadInterpretation`, `interpretPayload` | Interpret authorized bytes as a known value, absent payload, unknown encoding, or malformed value. Add an encoding-specific interpreter when needed. |
| `PayloadProjection`, `projectPayload` | Keep the original wire value and attach an optional separate decoded value and interpretation. |

### `payloadOperations`

`decode` requests a scoped server projection. `download` explicitly fetches an external payload reference after host authorization. Rendering or decoding a stored reference leaves the external object untouched.

## `temporal-gateway/server`

| Export | Contract |
| --- | --- |
| `connectTemporal`, `TemporalConnection`, `scopedCall` | Create and close a Node SDK connection, use its service client, and propagate one operation's deadline and cancellation signal. |
| `Access`, `AuthorizationCheck`, `RequestContext`, `createAuthorizationScopes` | Derive the trusted principal, grant or deny actions against resource references, and create or revoke opaque session scope identifiers. |
| `createSessionRefresh` | Coalesce a host-supplied refresh callback per session. Use `current`, `replace`, `refresh`, and `logout` to own the state and invalidate previous sessions with `onReplace`. |
| `installOperation`, `InstalledOperation`, `CallContext`, `OperationAudit` | Install one explicit handler with access to request context, deadline, cancellation, and dispatch tracking. Emit structured host audit events. |
| `OperationExecutor`, `createOperationExecutor`, `createHttpHandler` | Create an allowlist and authenticate each Fetch request before authorization and schema-validated dispatch. Supply a trusted origin and optional body limit and error callback. |
| `createWorkflowOperations`, `createWorkflowControlOperations` | Install Workflow read, message, history, reset, and control adapters for a configured SDK connection. Supply the operator identity and converter or export metadata where the adapter accepts them. |
| `createWorkerOperations`, `createActivityOperations`, `ActivityAdapterOptions` | Install Worker, queue, deployment, and Activity adapters. Supply a trusted Activity token authorization callback when enabling token commands. |
| `createNexusOperations`, `createAdministrationOperations` | Install Nexus endpoint and execution operations or the namespace, rule, Schedule, and batch operations. |
| `createWorkflowStreamOperations` | Install the optional stream operations with a host callback that selects the SDK client for the registered exact run. |
| `createServerPayloadDecoder`, `createPayloadOperations` | Use the host's SDK converter or install authorized server decoding and explicit external-download operations with limits. |
| `normalizeMessage`, `time` | Normalize a known protobuf message to a wire record or parse a precise timestamp value. Numeric enum values remain inspectable. |

## `temporal-gateway/testing`

`createFakeTransport` creates a deterministic `OperationTransport` with an explicit scope and a scriptable handler. It records `FakeCall` entries containing the operation ID, validated input, and request options such as an abort signal or timeout.

## OIDC-backed hosts

Your host signs users in and owns its OIDC session and cookie. Use `createHttpHandler` to derive the trusted principal and authorization scope from that session. If Temporal requires a bearer token, supply the current access token through the server-side SDK connection options accepted by `connectTemporal`. Use `createSessionRefresh` to coalesce refresh calls and `createAuthorizationScopes` to revoke the previous scope on session replacement or logout. The [OIDC session contract fixture](../../fixtures/oidc/session.contract.test.ts) exercises that lifecycle with an issuer.

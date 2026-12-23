# Native SDK extension points

This experiment uses Temporal TypeScript SDK 1.26.0 and the embedded Temporal Server 1.32.2. Run it with the repository toolchain.

```sh
pnpm test:sdk-extension
```

The [test](../fixtures/temporal/sdk-extension.test.ts) starts a real Temporal server, runs a native Workflow and Activity, and replays the recorded History through the official Worker API.

| Extension | Observed behavior | Candidate use |
| --- | --- | --- |
| Client and Worker plugins | Client setup attached a start interceptor and a codec. Worker setup installed interceptors and sinks. Offline replay called the replay configuration hook and did not call the normal Worker run hook. | Offer plugin registration for hosts that want a single entry point. The SDK labels plugin APIs experimental. |
| Client and Activity interceptors | The client observed a start request even when its later codec step refused to send it. The Worker observed only Activities executed live and exposed the attempt through Activity context. | Use interceptors for general lifecycle context. Treat a client observation before submission as an attempt until a result proves otherwise. |
| Workflow interceptor and sinks | The Workflow interceptor executed during offline replay. Its observation sink was suppressed while an explicit diagnostic sink reported the replay. | Use replay-safe diagnostic observation. A failed or timed-out Workflow Task can still call the live sink again. A sink does not supply a durable delivery guarantee. |
| Payload codec | The codec ran for recorded payloads during replay. Throwing from its encode step prevented a Workflow from starting. | Keep data conversion separate from optional telemetry. It is on the correctness path and must be compatible with recorded data. |
| Application wrapper | An Activity emitted a correlated observation on the healthy path. A simulated destination failure was caught and the Workflow still returned the same result. A plain Worker and client could use the wrapper during the same outage without plugins or interceptors. | Use a small opt-in Activity or application wrapper to identify semantic actions. Add a client or Worker interceptor where generic context is needed. |

The experiment treats observations as best effort and counts simulated export failures without changing Workflow results. It uses no network exporter inside Workflow code. Durable acknowledgement, buffering, deduplication and privacy policy belong to the event and transport contracts.

The proposed initial composition is an explicit wrapper for application semantics with optional client and Activity interceptors for lifecycle context. Whether to expose an experimental SDK plugin as a public convenience API is an owner choice. Keep data capture and export opt-in.

## Configure a Worker-side producer

Add the `sempiternal-web` version that includes native semantic instrumentation to your Worker project. Use the same `@temporalio/activity` version as the rest of your Temporal TypeScript SDK dependencies. Import the Node entry point, `sempiternal-web/server`, from the Worker process. Start with the executable example in [the SDK fixture](../fixtures/temporal/sdk-extension.test.ts). It starts a local Temporal server and uses a test collector to verify a lost acknowledgement and offline replay.

Construct the exporter during Worker setup with the authorized HTTPS ingest endpoint and a bearer credential. Connect the producer to the exporter's synchronous `accept` callback. Call `flush` from the Worker host's scheduler so the Activity can return without waiting for a network response. Each call drains at most one batch.

```ts
import { activityInfo } from '@temporalio/activity';
import {
  createNativeSemanticProducer,
  createNativeSemanticTransport,
  nativeSemanticActivityIdentity,
} from 'sempiternal-web/server';

export function makeActivities(ingest?: { endpoint: string; token: string }) {
  const transport = ingest
    ? createNativeSemanticTransport({
        ...ingest,
        onLoss(reason, count) {
          console.warn('Semantic telemetry dropped', { reason, count });
        },
      })
    : undefined;
  const producer = transport
    ? createNativeSemanticProducer({
        capture: 'metadata',
        accept: transport.accept,
      })
    : createNativeSemanticProducer();

  return {
    activities: {
      async report(value: number) {
        const result = value * 2;
        if (transport) {
          const identity = nativeSemanticActivityIdentity(
            'primary',
            activityInfo(),
          );
          if (identity?.attempt) {
            producer.observe({
              kind: 'tool',
              identity,
              observationId: identity.attempt.id,
              observation: { name: 'report', outcome: 'succeeded' },
            });
          }
        }
        return result;
      },
    },
    flush: () => transport?.flush(),
  };
}
```

Omit the ingest configuration to keep capture disabled. The producer uses registered names and opaque identifiers supplied by the application. The wrapper passes only approved metadata to the producer. The transport keeps queued events in Worker memory, with room for at most 128 events and 512 KiB of serialized event data. Each request carries at most 64 events and 256 KiB. Use an ingest receiver with the version 1 batch envelope that acknowledges a batch only after durable acceptance.

## Report funding source and execution location

Revision 2 of the [shared semantic event contract](https://www.npmjs.com/package/@lostgradient/backchannel), imported from `@lostgradient/backchannel/semantic-events-v2`, adds metadata to model observations. Tool, approval and artifact observations are the same in both revisions. To opt in, pass the revisions your receiver reads. The contract defines no message that carries that list, so your host supplies it from its own authenticated configuration.

```ts
import { activityInfo } from '@temporalio/activity';
import {
  createNativeSemanticProducer,
  createNativeSemanticTransport,
  nativeSemanticModelDispatchIdentity,
} from 'sempiternal-web/server';

export function reportModelCall(
  transport: ReturnType<typeof createNativeSemanticTransport>,
  receiverVersions: readonly number[] | undefined,
) {
  const options = {
    capture: 'metadata' as const,
    receiverVersions,
    accept: transport.accept,
    onDowngrade: (omittedFields: readonly string[]) => {
      console.warn('Semantic fields omitted', { omittedFields });
    },
    onLoss: (reason: string, count: number) => {
      console.warn('Semantic telemetry dropped', { reason, count });
    },
  };
  const producer = createNativeSemanticProducer(options);
  // Call this when your host learns that the receiver reads different revisions.
  function advertise(next: readonly number[] | undefined) {
    options.receiverVersions = next;
  }
  function report(inputTokens: number, outputTokens: number) {
    const dispatch = nativeSemanticModelDispatchIdentity(
      'primary',
      activityInfo(),
      { callKey: 'summarize', dispatchKey: crypto.randomUUID() },
    );
    if (!dispatch) return;
    producer.observe({
      kind: 'model',
      identity: dispatch.identity,
      observationId: dispatch.dispatchId,
      observation: {
        provider: 'registered-provider',
        model: 'registered-model',
        outcome: 'succeeded',
        billing: 'api-key',
        purpose: 'model-inference',
        connection: { scope: 'workspace', id: 'account-1' },
        senderClaim: { runtime: 'customer-managed' },
        usage: {
          inputTokens: { source: 'provider-reported', tokens: inputTokens },
          outputTokens: { source: 'provider-reported', tokens: outputTokens },
          cachedInputTokens: { source: 'unknown' },
          reasoningTokens: { source: 'unknown' },
        },
      },
    });
  }
  return { advertise, report };
}
```

- `connection` is the model account that paid for the call. It is separate from `identity`, which names the Temporal execution. `billing` is `plan` for a subscription, `api-key` for a metered key, `platform` for a managed gateway or other platform billing, and `none` for a local model.
- `senderClaim` says where the call ran, which boundary enforced policy, and which Worker or gateway was involved. These are the sender's statements. The producer never marks a gateway as verified. A receiver compares the claim with the gateway identity its own authentication established, using `verifySemanticGatewayClaim`.
- Each token count is `provider-reported`, `estimated` or `unknown`.
- An absent `charge`, `modeledRetailValue` or `quota` is unknown, not zero. A measured zero is `'0'`. An estimated retail price belongs in `modeledRetailValue`.
- The producer refuses a `charge` as `invalid` unless `evidence` includes `provider-response`, `provider-usage-report` or `gateway-record`. A host meter or price catalog alone cannot support a charge.
- References in `connection`, `worker`, `gateway` and `evidence` are short opaque identifiers. The contract refuses anything shaped like a secret, including any run of 40 or more letters and digits, so the hashed operation and dispatch IDs from the identity helpers cannot be used there.
- The producer copies only the contract's fields, at every level of the observation, and drops the rest. Provider, model, operation and tool names are free text, so callers must supply opaque labels.

### Receivers that read different revisions

The producer chooses the revision when it builds each event. It reads `receiverVersions` from the options object you passed, so assigning a new list to that property changes later events.

| Advertised list | Sent | Result of `observe` |
| --- | --- | --- |
| Includes `2` | Revision 2 | `captured` |
| Includes `1` but not `2`, or no list | Revision 1, downgraded | `captured`, and `onDowngrade` names the omitted fields |
| A list with neither, including an empty list | Nothing | `unsupported-revision`, and `onLoss` counts it |

"No list" means `receiverVersions: undefined` on a producer that also has `onDowngrade` and `onLoss`. A receiver list or an `onDowngrade` callback, present when the producer is created, selects this form. With neither, `createNativeSemanticProducer` is a revision 1 producer: its types refuse a revision 2 model observation and report nothing as downgraded, and untyped callers lose every revision 2 field without a report. The types require both callbacks with a list. An untyped caller who passes a list without them still gets the revision the list selects, but no downgrade or loss notification.

A revision 1 receiver cannot learn the funding source (`billing`), the purpose, the model account (`connection`), the execution location and enforcement claim (`senderClaim`), the charge, the modeled retail value, the quota, the evidence, or cached input and reasoning counts. It gets an input or output count only when a provider reported it for a committed event, with no statement of its source. An estimated, unknown or provisional count is omitted and named as `usage.inputTokens` or `usage.outputTokens`.

The batch and acknowledgement envelopes stay at version 1, and one batch holds events of one revision, in queue order. A receiver must accept revision 2 events inside the version 1 envelope before its host advertises `2`.

A receiver that rolls back refuses a revision 2 batch. The transport drops that batch and counts it as `rejected-batch` for a permanent HTTP error, or `retry-exhausted` otherwise. The shared contract advises keeping refused revision 2 events until the receiver advertises revision 2 again. This transport deliberately does not, because held events would fill its bounded in-memory queue and block revision 1 delivery. When a receiver rolls back, assign its new list to `receiverVersions`, as `advertise` does above, so later events are built as revision 1. Events already queued as revision 2 are not rebuilt.

## Measure capture overhead

Run `pnpm bench:semantic-capture` using the pinned Node version. The benchmark warms each path and rotates the sample order. It measures one sample application operation with capture absent, disabled, and enabled with an in-memory receiver. Results report a median and an interquartile range in nanoseconds per operation. The measurement covers local capture and validation ahead of network delivery.

One macOS ARM64 run on Node `26.13.1` used seven samples of 20,000 operations per path.

| Path                                        | Median  | Middle 50%   |
| ------------------------------------------- | ------- | ------------ |
| Application operation without capture       | 0.69 µs | 0.60–0.92 µs |
| Application operation with capture disabled | 0.84 µs | 0.59–1.32 µs |
| Application operation with metadata capture | 7.86 µs | 6.39–8.35 µs |

A repeat on the same platform and Node version measured 0.55 µs without capture (0.51–0.72 µs), 0.55 µs with capture disabled (0.50–0.73 µs), and 4.99 µs with metadata capture (4.95–5.11 µs). The disabled and uninstrumented ranges overlapped in both runs. Enabled capture added 4.4–7.2 µs to the median across the two runs. Use the same benchmark on your Worker host to measure its local capture cost.

## Correlate model requests across Activity retries

Use `nativeSemanticModelDispatchIdentity(connectionId, activityInfo(), keys)` in the Worker around the actual provider request. The connection ID identifies the configured Temporal connection. Resolve the model account independently on the Worker.

- Choose an opaque `callKey` for each logical call within the Activity. Persist it before dispatch, for example as part of the Activity input recorded in History, and reuse it on retry. Parallel calls in the same Activity each need their own stable key. The helper scopes the operation to the exact connection, namespace, Workflow, Run, Activity, and call key. An Activity retry keeps the operation ID and changes the attempt ID.
- Allocate a fresh opaque `dispatchKey` before every actual provider request, including any fresh request the same attempt makes. Record the returned `dispatchId` with the exact execution and attempt, and associate the provider receipt with that record when it arrives. Use the dispatch ID as the producer's `observationId`. Work that fails before the request is sent has no dispatch, so report nothing for it.
- To be able to report a call again after a restart, save the complete event that `accept` receives in the same durable record as the provider receipt, and do it before you call `flush`. Any process can then pass that saved event to the `accept` of its own transport. Its `eventId`, `streamId`, `sequence` and content are unchanged, so a receiver that already holds it sees an exact duplicate. When a receipt has no saved event, nothing was sent, so call `observe` once.
- Do not call `observe` again from another process or producer for a call that was already reported. Each producer has its own random `streamId`, and the contract's `semanticModelCallKey` includes it, so a receiver records a second call and counts its tokens twice. Observing again through the same producer keeps the `streamId` and `observationId`, and so the same call, under a new `eventId`. A receiver must total usage once for each call, from committed events.
- When a stream ends early, report a `provisional` `started` event when the first data arrives and then a `committed` `failed` event with the same `observationId`. Leave the counts `unknown` in revision 2 and absent in revision 1, never zero. A revision 1 producer keeps any counts you pass on a provisional event, so pass none until the provider reports final counts.
- If the response is lost, reconcile against durable dispatch records and any provider receipt or provider-supported idempotency contract before treating the retry as a duplicate. The Temporal attempt number alone cannot establish whether the prior request reached the provider.
- A new Run gets a new operation, attempt and dispatch identity. To group calls intentionally across Runs of the same Workflow, supply a persisted `crossRunCorrelationKey` for that business operation. Keep the returned `crossRunCorrelationId` alongside the dispatch record. The v1 event continues to identify the exact Run.

The helper returns `undefined` when the SDK context has no Workflow execution. Pass opaque identifiers only. See the [native model Activity example](native-quickstart.md#run-a-native-model-activity-with-a-worker-local-key) for a loopback request and opt-in observation.

## What the queue can lose

The transport's queue is memory in the Worker process. `onLoss` reports what the transport refuses or gives up on while that process runs. `retry-exhausted` means no acknowledgment arrived, so the receiver can still hold some of those events. When a process is killed or exits before a flush, its queued events are gone and nothing can report them. A retry on another process reports its own requests only. To find the gap, compare the receiver's observations with the provider's records or with dispatch records your host stores durably. Call `flush` from the Worker host, including before a planned shutdown.

Run `pnpm test:semantic-lifecycle` to exercise this against a local Temporal server. The [test](../fixtures/temporal/semantic-lifecycle.test.ts) uses a loopback model provider and a loopback receiver that the transport reaches through an injected `fetch`. It runs Activity retries, a cut stream, a lost acknowledgment and offline replay on both schema revisions, and overlapping Workers, a killed Worker process, an unavailable receiver and a full queue on revision 2. It does not exercise TLS, a real model provider, a hosted receiver or the `sempiternal-web/server/worker` adapter. The nightly workflow runs it.

## Revision 2 capture cost

The benchmark also measures a revision 2 model observation with a charge and evidence. It validates more fields than the tool observation in the other rows, so compare it with them only as the cost of that shape. One macOS ARM64 run on Node `26.13.1`, on a machine whose one-minute load average was 112 before the run and 97 after it, used seven samples of 20,000 operations per path.

| Path                                  | Median   | Middle 50%     |
| ------------------------------------- | -------- | -------------- |
| Application operation without capture | 0.86 µs  | 0.72–1.00 µs   |
| Revision 1 tool metadata capture      | 7.53 µs  | 6.62–8.34 µs   |
| Revision 2 model metadata capture     | 45.65 µs | 41.14–52.83 µs |

The load inflates every row. A revision 2 capture cost about six times as much as a revision 1 capture in the same run. Measure on your Worker host before relying on either number.

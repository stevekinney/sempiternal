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

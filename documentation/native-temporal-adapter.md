# Native Temporal adapter guide

Use the official Temporal TypeScript SDK 1.26.0 and the shared operations from `sempiternal-web`. The initial self-hosted server floor is 1.31.5. The embedded reference server is 1.32.2. The floor applies to the operations exercised by the compatibility suite. Consult the [feature prerequisites](compatibility.md#feature-prerequisites) before enabling an operation that depends on server flags, namespace settings, or Worker support.

The application owns its Workflow code, Workers, Task Queue, and message schemas. The adapter supplies Temporal identity, workflow commands, and evidence about execution. Application concepts such as agent sessions, approvals and model calls need an explicit application contract.

## Execution and command identity

Persist the configured connection, Namespace, Workflow ID and Run ID. A Workflow ID can be reused, and retries, Continue-as-New and reset can create different Run IDs. A current-run lookup can help a user find a Run. Persist the resolved exact identity before reading command state or dispatching a mutation. Observe and adopt an explicit successor only when the caller asks to follow the run chain.

| Application intent | Native operation | Adapter behavior |
| --- | --- | --- |
| Start execution | `workflow.start` | Supply a caller-owned request ID and retain the exact execution returned by Temporal. Retry an uncertain dispatch with the same identity and request ID. Where the host enables it, use the write receipt to reconcile a lost response. |
| Discover and inspect | `workflow.search`, `workflow.describe`, `history.page` | Discover with Visibility, which can lag writes. Use exact Describe and History for execution evidence. Carry page tokens verbatim and keep reads bounded. |
| Read live application state | `workflow.query` | Use an application-registered Query and a compatible Worker. Report query unavailability separately from execution failure. A Query does not produce a durable History event. |
| Deliver an asynchronous message | `workflow.signal` | Supply a request ID and exact execution for the registered Signal. An acknowledgement means Temporal recorded the delivery. The application decides how to expose handling or business success. |
| Submit a command with an outcome | `workflow.update`, `workflow.poll-update` | Persist an Update ID and the exact Run before dispatch. Distinguish accepted from completed or failed. After a timeout or reconnect, poll with the same identity and Update ID. For an application approval, use `approval.decide` with a Workflow built on `openApproval`, as the [approval protocol](native-approval-contract.md#approval-protocol) describes. |
| Cancel or terminate | `workflow.request-cancellation`, `workflow.terminate` | Cancellation is cooperative and its request acknowledgement precedes a terminal result. Termination is a separate privileged action. Confirm the exact target and observe the close event to report the result. |
| Observe completion or continuation | `workflow.result` | Default to one Run and preserve the encoded result or failure. A Continue-as-New result exposes the successor. Follow only native links when requested, and keep the original and latest identities distinguishable. |
| Repair or replay | `workflow.prepare-reset`, `workflow.apply-reset-plan`, `history.export`, SDK replay | Review a reset plan against its exact Run and event. Reset may return a new Run. Offline replay needs encoded History and a compatible Workflow bundle. Replaying Workflow decisions does not imply that another Activity attempt or external tool call happened. |

Operation metadata and request/response formats are defined in the [public API guide](api-reference.md) and [operator reference](operator-reference.md). Preserve the normalized error and treat unknown command outcomes as pending reconciliation. The host supplies authorization for each operation and own scope. Keep payloads encoded at the integration boundary and decode only when the host explicitly authorizes it. [History and payload integration](integration.md#history-and-payloads)

## Representative fixture

The held-Update fixture registers a typed Update, Query and two Signals in [held-update-contract.ts](../fixtures/temporal/held-update-contract.ts). Its [verifyHeldUpdate](../fixtures/temporal/held-update-assertions.ts) scenario starts a real Workflow with update-with-start, targets the known Run, submits the same durable Update identity again, and distinguishes conflict, handler failure, worker replacement and successful completion. It then replays the completed and withdrawn histories. The approval protocol's witness, `verifyApprovalRequests`, runs in the `approval` scenario. The [native approval contract](native-approval-contract.md) records each guarantee and the semantics it leaves open. Run both with the pinned repository toolchain.

```sh
pnpm --filter sempiternal... run build
pnpm --filter @temporal-toolkit/temporal-fixture run test:temporal --profile standard --scenario held-update
pnpm --filter @temporal-toolkit/temporal-fixture run test:temporal --profile standard --scenario approval
```

Use the [Workflow lifecycle fixture](../fixtures/temporal/workflow-lifecycle.ts) and [relationship assertions](../fixtures/temporal/workflow-relationship-assertions.ts) for native retry, Continue-as-New, ID reuse, and cross-Workflow behavior. Use [workflow-result parity](../fixtures/temporal/workflow-result-parity.ts) and [write recovery parity](../fixtures/temporal/recovery-parity.ts) to check an exact result, successor following, and uncertain-response reconciliation over shared transports. [Replay assertions](../fixtures/temporal/replay-assertions.ts) cover the compatible bundle, incompatible bundle, and divergence outcomes.

```sh
pnpm --filter @temporal-toolkit/temporal-fixture run test:temporal --profile standard --scenario workflow-lifecycle
pnpm test:parity
pnpm test:compatibility
```

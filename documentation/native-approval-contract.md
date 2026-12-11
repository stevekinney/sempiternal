# Native approval and command contract

The approval sample is the representative application contract for durable commands on a native Temporal Workflow. It uses only the official TypeScript SDK and the shared `sempiternal-web` operations, with no host agent runtime. The contract lives in [approval-contract.ts](../fixtures/temporal/approval-contract.ts). The Workflow is `approvalWorkflow` in [workflows.ts](../fixtures/temporal/workflows.ts). The live and replay witness is `verifyApproval` in [approval-assertions.ts](../fixtures/temporal/approval-assertions.ts).

This page records what the sample guarantees today and which proposed portable approval semantics it does not implement. The [native adapter guide](native-temporal-adapter.md#execution-and-command-identity) maps each intent to a native operation.

## Messages

`approvalWorkflow(expiresAt)` declares protocol version `1`. Its input is the decision deadline in Workflow time, in epoch milliseconds.

| Contract key | Kind and name | Input and output | Behavior |
| --- | --- | --- | --- |
| `decide` | Update `decide` | `[{ version, decision }]` returns `approved` or `rejected` | The validator admits one decision for the current version. The handler reserves the version and waits for release or withdrawal. |
| `status` | Query `decision` | No arguments; returns `{ version, pending, decision? }` | Reads the current version, whether a decision is reserved, and the applied decision. A Query writes no History. |
| `release` | Signal `allowDecision` | No arguments | Lets the reserved decision apply. The first release or withdrawal wins. |
| `withdraw` | Signal `withdrawDecision` | No arguments | Fails the reserved decision before it applies. |

Each rejection is a non-retryable `ApplicationFailure` with a stable type.

| Failure type | Raised by | Condition |
| --- | --- | --- |
| `InvalidDecision` | Validator | The input does not parse against the strict `decide` schema. |
| `ExpiredDecision` | Validator | Workflow time has reached `expiresAt`. |
| `DecisionConflict` | Validator | The version is stale, a decision is already reserved, or one is applied. |
| `DecisionWithdrawn` | Handler | A withdrawal arrived before release. |

A validator rejection completes the Update without writing History. A handler failure is recorded as the Update's completed outcome.

## Command lifecycle

1. The caller creates an Update ID and resolves the exact Run. Persist the connection, Namespace, Workflow ID, Run ID and Update ID before dispatch.
2. Dispatch `workflow.update`, or `workflow.update-with-start` to create the Run in the same call. An `accepted` response has no outcome. It is the acknowledgement that Temporal durably recorded the command.
3. After a timeout, disconnect or Worker replacement, call `workflow.poll-update` with the same Run and Update ID. Don't send a new Update ID for the same intent.
4. Report success only from a `completed` stage with a `success` outcome. A `failure` outcome carries one of the types above.

## Evidence

Supported rows are witnessed by `pnpm --filter @temporal-toolkit/temporal-fixture run test:temporal --profile standard --scenario approval` on the embedded Temporal Server 1.32.3. The minimum-server compatibility suite doesn't run this scenario. Unsupported and unverified rows describe what the sample lacks or doesn't exercise.

| Item | Result | Witness |
| --- | --- | --- |
| Stable command identifier | **Supported** for the caller-owned Update ID on an exact Run. | Update-with-start reuse returns the same Update ID. Polling after a client reconnect and Worker replacement uses the same identity. |
| Durable deduplication | **Supported** by Update ID within one Run. | A duplicate sent while the decision is pending returns the original acceptance. On the embedded server, a resend after the Run closed returns the stored `approved` outcome. History holds exactly one accepted and one completed Update event. |
| Conflict on a reused ID with changed content | **Unsupported.** | Both duplicates above carry `rejected` and still receive the original `approved` acceptance or outcome. Temporal compares Update IDs, not arguments, and the sample keeps no content digest. |
| Deduplication across Runs | **Unverified.** | Update IDs are scoped to a Run. The sample never continues as new and carries no ledger across Runs. |
| Exact parameter validation | **Supported** for the decision input. | The strict schema rejects version `0` as `InvalidDecision`. A second decision for the reserved version is a `DecisionConflict`. Neither rejection reaches History. |
| Binding to an approval request and action parameters | **Unsupported.** | The input carries only `version` and `decision`. There is no approval ID, exact revision, operation reference or immutable action parameter set. |
| Expiry at admission | **Supported.** | A decision submitted after `expiresAt` fails as `ExpiredDecision`, and the status Query reports no pending decision. |
| Expiry after acceptance | **Unverified.** | Expiry is checked only by the validator. No timer closes the request, and a reserved decision that outlives `expiresAt` is not exercised. |
| Application cancellation | **Supported.** | `withdrawDecision` fails the accepted Update as `DecisionWithdrawn`, and the Workflow returns `withdrawn`. |
| Native cancellation request | **Unverified.** | The handler has no cancellation-scope handling, and `workflow.request-cancellation` is not exercised against a pending decision. |
| Acknowledgement | **Supported.** | Update-with-start returns `accepted` without an outcome. Polling with a stopped Worker stays `accepted`. The release Signal returns `accepted`, and completion follows after the replacement Worker starts. An unauthorized dispatch is `FORBIDDEN` and `not-dispatched`. |
| Recorded reviewer identity | **Unverified.** | The sample does not assert the authenticated principal on the accepted Update. Authorization comes from the host's operation scope. |
| Replay | **Supported** for closed decisions. | The completed decision, including its Worker replacement, and the withdrawn decision both replay against the same Workflow bundle. Validator rejections write no History, so replay cannot witness them. |

## Open contract choices

The sample does not settle these. Each one changes what a portable approval command guarantees.

- Whether a reused command ID with different content must be a conflict. Native deduplication returns the original result. A conflict needs an application ledger that keeps a digest for each Update ID.
- Whether decisions are single-use or a reusable authorization.
- Which outcome wins when a recorded decision races expiry or cancellation, and whether the Workflow owns an expiry timer.
- How the approval ID, exact revision and action parameters are represented and validated, and whether the receiver records the authenticated principal.
- Whether deduplication must survive Continue-as-New.
- How a native cancellation request treats a pending decision.

## Run the witness

```sh
pnpm --filter sempiternal-cli... run build
pnpm --filter @temporal-toolkit/temporal-fixture run test:temporal --profile standard --scenario approval
```

# Native approval and command contract

The approval sample is the representative application contract for durable commands on a native Temporal Workflow. It uses only the official TypeScript SDK and the shared `sempiternal-web` operations, with no host agent runtime. The contract lives in [approval-contract.ts](../fixtures/temporal/approval-contract.ts). The Workflow is `approvalWorkflow` in [workflows.ts](../fixtures/temporal/workflows.ts). The live and replay witness is `verifyApproval` in [approval-assertions.ts](../fixtures/temporal/approval-assertions.ts). The sample stays as the witness for the Update lifecycle: the accepted stage, polling an Update, replacing the Worker, and update-with-start. Reviewers decide through the [approval protocol](#approval-protocol), which is what the Temporal UI's domain view reads; the domain view does not recognise this sample.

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

## Contract decisions

The owner accepted these defaults for the production approval contract on 2026-12-11. The version-1 sample above does not implement them. The [approval protocol](#approval-protocol) below does, except approver restriction. Results marked _probed_ come from one scratch run on the embedded Temporal Server 1.32.3, not from the witness scenario. The 1.31.5 minimum was not exercised. Everything else is design reasoning or precedent and still needs a regression test.

### Trust boundary

Every decision passes through the Sempiternal host. The host authenticates the reviewer, derives the Update ID and stamps the reviewer's identity. The Workflow can't see who sent an Update, so these protections hold only if no other caller can write to the Namespace.

- _Probed:_ a caller with direct write access reused an Update ID with changed content and received the original outcome.
- _Probed:_ with `frontend.enablePrincipalPropagation` on, the server recorded the caller's JWT principal on the started, Signaled and cancel-requested events. It recorded the Worker's principal on the Update accepted and completed events. This behavior is undocumented. Treat server principals as corroborating evidence, not as the reviewer record.

### Server dependence

Most of the design lives in Workflow code and the host, so it is independent of the server version. That covers validators, the command ledger, the expiry timer and the cancellation handling. It still depends on the server in four ways.

- **Workflow Updates.** The server must support them. The probes ran only on 1.32.3, and the 1.31.5 minimum was not exercised.
- **Server behavior read from source, not documented.** Returning a stored outcome after the Run closes and retrying unaccepted Updates across Continue-as-New both come from server source.
- **Limits are configuration.** In-flight and per-Run Update limits are dynamic config, and a self-hosted operator can change them.
- **Principals are off by default.** Principal attribution needs server 1.31.0 or later, `frontend.enablePrincipalPropagation` and an authorizer that returns a principal. The trust boundary also needs an authorizer, because a server without authorization lets any caller write to the Namespace.

### Decisions

1. **A reused command ID with changed content is a conflict.** The host derives the Update ID from the command ID and a digest of the bound content. An exact retry keeps the Update ID, so native deduplication returns the stored outcome. Changed content produces a new Update ID. The validator finds the command ID in the Workflow's ledger with a different digest and rejects it as `CommandConflict`, which writes no History. The validator also rejects an Update ID that doesn't match its content as `UnboundCommand`.
   - _Probed:_ an exact retry, the changed-content conflict and the unbound ID each behaved as described.
   - **Limit:** the check runs only while the Run is open. After close, a new Update ID gets `workflow execution already completed`, so the host must read the stored receipt from History and report the conflict itself.
2. **Decisions are single-use.** One decision settles one exact revision and authorizes the bound action once. A reusable authorization, such as a pre-approved change template, would be a separate policy object with its own scope, expiry and revocation. It is deferred.
3. **The Workflow owns the clock, and acceptance records the decision.** A durable timer closes the request at `expiresAt` in Workflow time. The validator admits a decision only while the request is open and Workflow time is before `expiresAt`, and the handler records the decision synchronously at acceptance. Expiry and cancellation never revoke a recorded decision. They only govern whether the bound action still runs.
   - _Probed:_ the current sample applied a decision that was accepted before `expiresAt` and released one second after it. That violates this rule.
   - _Probed:_ with a timer, an undecided request returned `expired`. An on-time decision cancelled the timer in the same Workflow task.
   - **Unverified:** a decision and the timer firing in the same instant. The "first recorded wins" tie-break is reasoning from deterministic Workflow time.
   - After the Run closes, a late decision receives `workflow execution already completed`, not `ExpiredDecision`, so the host maps closed Runs to a typed refusal.
4. **The decision binds the exact action and records the reviewer.** The decision carries the approval ID, exact revision, a digest of the operation reference, target, action version and parameters, and the outcome. The host adds the authenticated reviewer, and the command digest covers it too. The Workflow rejects a stale revision or a mismatched action digest. A changed target, action version or parameter set requires a new revision. Raw parameters stay with the operation owner, and reviewers see an authorized projection.
   - **Unverified:** the command digest was probed. The binding to the approval revision and action digest is not yet tested.
5. **One Workflow Execution per approval request, with no Continue-as-New.** Deduplication is native within one Run, and the request stays well under the 2,000-Update-per-Run default limit. A long-lived Workflow that must continue as new carries a bounded ledger of command IDs, digests and receipts into the next Run.
   - _Probed:_ without a ledger, the same Update ID sent to the new Run executed again.
   - _Probed:_ with a carried ledger, the same Update ID returned the stored receipt.
   - _Probed:_ a retry pinned to the original Run returned that Update's stored outcome.
   - **Unverified:** Updates in flight at Continue-as-New were not exercised.
6. **Native cancellation withdraws the open request.** A pending decision fails with a stable application failure type rather than the raw `CancelledFailure`. A recorded decision stands. If its bound action has not started, it does not start. If the action has started, the operation owner reconciles it.
   - _Probed:_ today a pending decision fails with `CancelledFailure`, the Workflow ends `CANCELLED`, and a resend with the same Update ID returns the same failure. The TypeScript SDK runs Update handlers in the root cancellation scope.

## Approval protocol

The production contract ships in `sempiternal-web`. Workflow code imports `openApproval` from `sempiternal-web/approval/workflow`, or from `sempiternal/approval`, which re-exports it. Hosts and clients use the `approval.decide` and `approval.inspect` operations, which every operator installs. The CLI commands are `approval decide` and `approval inspect`, and the MCP tools are `temporal_approval_decide` and `temporal_approval_inspect`.

| Piece | Where | What it does |
| --- | --- | --- |
| Messages | [approval-protocol.ts](../packages/web/src/approval-protocol.ts) | Query `sempiternal.approval.state` and Update `sempiternal.approval.decide`, protocol version `1`. A request carries `approvalId`, `revision`, `actionDigest`, a display `action` and `expiresAt`. |
| Workflow helper | [approval-workflow.ts](../packages/web/src/approval-workflow.ts) | `openApproval(request)` registers both messages and returns a controller with `state`, `settled`, `revise(next)` and `withdraw(reason)`. A timer expires the request. Workflow cancellation closes it as `canceled`. |
| Digests | [approval.ts](../packages/web/src/approval.ts) | `approvalActionDigest` hashes the canonical JSON of the operation, target, version and parameters. The command digest hashes the decision content, reviewer included. |
| Host operations | [server/approval.ts](../packages/web/src/server/approval.ts) | `approval.decide` stamps the authenticated principal as reviewer, derives the Update ID `commandId.commandDigest` and waits for the outcome. `approval.inspect` returns the state Query and an audit trail read from History. |

The validator refuses in this order. Each refusal is a non-retryable `ApplicationFailure`. `approval.decide` reports `InvalidDecision` and `UnboundCommand` as `INVALID_INPUT`, and every other type as `CONFLICT`. The failure type is in `details.failureType`.

| Failure type | Condition |
| --- | --- |
| `InvalidDecision` | The input does not parse. |
| `UnboundCommand` | The Update ID is not `commandId.commandDigest` for this content. Only a caller that skips `approval.decide` can hit this. |
| `CommandConflict` | The command ID was already used with different content. On a closed Run, the host finds the earlier command in History and reports the same type. |
| `ApprovalCanceled` | The request was withdrawn or the Workflow was canceled. |
| `DecisionConflict` | Another decision already settled the request. On a closed Run, the host finds that decision in History and reports the same type. |
| `ExpiredDecision` | Workflow time has reached `expiresAt`. |
| `ActionMismatch` | The approval ID or action digest differs from the open request. |
| `StaleRevision` | The revision differs from the open request. |
| `ApprovalClosed` | Host only: the Run closed without a decision, by expiry, withdrawal, cancellation or another ending, and the command is new. |

The handler settles a decision as soon as it is accepted, so no decision is ever pending. Retrying the same command, with the same content, returns the original receipt, also after the Run closes. The embedded server answers that retry from its own Update record. If a server refuses it as not found instead, the host reads the receipt from History. If History holds the command but its outcome cannot be decoded, or History cannot be read in full, the host reports `UNKNOWN_OUTCOME` with `reconcile-first`, not a refusal.

The reviewer is the principal the host authenticated. A request without one is refused as `UNAUTHENTICATED` and `not-dispatched`. Local hosts use one fixed identity: the CLI's configured identity, the UI's local trust principal, or `embedded-mcp` on the CLI's MCP listener. On those hosts, every caller who can reach the operation decides as that identity.

An `approvers(check)` policy on `createTemporalOperator({ approvals })` can refuse a principal before dispatch, as `FORBIDDEN` and `not-dispatched`. Who may approve, by role or group, waits on the identity work in SEM-35.

### Witness

`verifyApprovalRequests` in [approval-request-assertions.ts](../fixtures/temporal/approval-request-assertions.ts) runs in the `approval` scenario against `approvalRequestWorkflow` in [workflows.ts](../fixtures/temporal/workflows.ts), on the embedded Temporal Server 1.32.3. It witnesses:

- the reviewer stamped from the authenticated principal;
- an exact retry returning the same receipt, before and after the Run closes;
- changed content under a used command ID refused as `CommandConflict`, before and after close, including a Run that closes in the task that accepted the decision;
- two reviewers deciding at once, with exactly one winner and a `DecisionConflict`;
- a later reviewer on a closed, decided Run refused as `DecisionConflict`;
- `StaleRevision` and `ActionMismatch` after a revision;
- expiry by timer, then `ApprovalClosed`;
- withdrawal and native cancellation;
- a principal refused by the approver policy;
- a forged Update ID refused as `UnboundCommand`;
- the audit trail from `approval.inspect`;
- replay of every closed History against the same bundle.

Not witnessed: Continue-as-New with a carried ledger, and the 1.31.5 minimum server.

## Run the witness

```sh
pnpm --filter sempiternal... run build
pnpm --filter @temporal-toolkit/temporal-fixture run test:temporal --profile standard --scenario approval
```

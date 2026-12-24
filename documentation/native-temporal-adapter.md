# Native Temporal adapter guide

Use the official Temporal TypeScript SDK 1.26.0 and the shared operations from `sempiternal-web`. The initial self-hosted server floor is 1.31.5. The embedded reference server is 1.32.3. The floor applies to the operations exercised by the compatibility suite. Consult the [feature prerequisites](compatibility.md#feature-prerequisites) before enabling an operation that depends on server flags, namespace settings, or Worker support.

The application owns its Workflow code, Workers, Task Queue, and message schemas. The adapter supplies Temporal identity, workflow commands, and evidence about execution. Application concepts such as agent sessions, approvals and model calls need an explicit application contract.

## Host customer-managed Activities

`sempiternal-web/server/worker` lets a Node process run approved Activities against an existing Temporal Namespace and report to a receiver you choose. It needs no installed control plane. A receiver implements the registration, heartbeat and eligibility rules of the [Worker contract](https://www.npmjs.com/package/@lostgradient/backchannel). The adapter adds no transport, queue or database of its own.

```ts
import { NativeConnection } from '@temporalio/worker';
import {
  createTemporalWorkerAdapter,
  currentWorkerAttempt,
  type TemporalWorkerEnrollment,
} from 'sempiternal-web/server/worker';

export async function hostActivities(
  enrollment: TemporalWorkerEnrollment,
  chargeProvider: (amount: number, signal: AbortSignal) => Promise<string>,
) {
  const connection = await NativeConnection.connect({
    address: 'localhost:7233',
  });
  const worker = createTemporalWorkerAdapter({
    connection,
    namespace: 'default',
    taskQueue: 'payments',
    principal: 'owner-1',
    scope: 'workspace-1',
    installationId: 'installation-1',
    bindingId: 'binding-1',
    workerId: 'worker-1',
    deployment: { name: 'payments', buildId: '2026-12-23' },
    concurrency: 4,
    shutdownGraceTime: '30s',
    enrollment,
    resolveCapabilities: () => ({
      activities: {
        async charge(amount: number) {
          const attempt = currentWorkerAttempt();
          if (!attempt?.currentAuthority().ok)
            throw new Error('authority lost');
          return chargeProvider(amount, attempt.signal);
        },
      },
      capabilities: ['cancellation', 'graceful-drain'],
    }),
  });
  await worker.startWorker();
  return worker;
}
```

Enrollment secrets belong inside your `register`, `heartbeat` and `readSnapshot` functions, provider clients inside your Activity functions, and Temporal credentials on the connection you create. You close that connection after `stopWorker`.

### Eligibility and authority

`startWorker` resolves capabilities and registers before it creates the SDK Worker, so a refused Worker never polls. It refuses an invalid description, a rejected or unreadable registration response, another contract version, another scope, an accepted value you did not claim, a revoked grant and an expired record. It resolves once the SDK reports an outstanding Activity poll. Until then `localPermission()` returns `disabled`, and your receiver should record that value for the candidate. Heartbeats start as soon as registration is accepted and report `busy` until the Worker is ready, so a slow start stays inside the freshness window.

Only Activities that are both local and accepted are registered with the SDK. An Activity named `default` is refused, because the SDK would run it for any unknown name. A capability the receiver grants never adds an implementation.

Every task is admitted and authorized from a fresh `readSnapshot` before its function runs. The principal and scope come from your options, never from Activity headers, which the caller controls. A refused task fails with a retryable `WorkerAdmissionRefused` failure that carries a fixed reason. The Worker requires no contract capability, connection or billing intent per Activity. A receiver enforces those when it chooses the Task Queue, and an Activity that calls a provider can [authorize each call](#authorize-each-provider-call).

`operationId` is derived from the Namespace, Workflow ID, Run ID and Activity ID, or the Activity Run ID for a standalone Activity. It is the same across retries, so use it as a provider idempotency key where the provider supports one.

### Authorize each provider call

Admission covers the Worker. It does not say that this operation may use this provider connection now. `createCustomerActivityGuard` asks that inside the Activity, on every attempt, and hands your provider code a credential only after the answer is yes.

```ts
import {
  createCustomerActivityGuard,
  CustomerProviderRejection,
  type CustomerActivityVerifier,
  type CustomerConnectionResolver,
} from 'sempiternal-web/server/worker';

export function chargeActivity(
  verify: CustomerActivityVerifier,
  resolveConnection: CustomerConnectionResolver<string>,
  chargeProvider: (
    amount: number,
    apiKey: string,
    idempotencyKey: string,
    signal: AbortSignal,
  ) => Promise<{ receipt: string } | { rateLimited: true }>,
) {
  const guard = createCustomerActivityGuard({ verify, resolveConnection });
  return async function charge(input: unknown) {
    return guard.dispatch({
      input,
      parseInput(value) {
        const { amount, ...unknownKeys } = value as { amount: unknown };
        if (typeof amount !== 'number' || Object.keys(unknownKeys).length)
          throw new Error('unexpected input');
        return { amount };
      },
      async send({ input, credential, idempotencyKey, signal }) {
        const answer = await chargeProvider(
          input.amount,
          credential,
          idempotencyKey,
          signal,
        );
        if ('rateLimited' in answer)
          throw new CustomerProviderRejection({ retryable: true });
        return answer.receipt;
      },
    });
  };
}
```

The guard runs these steps in order, and any refusal means `send` never runs:

- It refuses a call outside an adapter attempt. An attempt ends when your Activity function settles, so a call you leave running past that sends nothing. If the attempt had already sent, a later call reports that send instead.
- It allows one provider call in an attempt, whichever guard makes it. A call that overlaps one still being authorized waits for it. If that one reaches its send, the other fails with `CustomerProviderOutcomeUnknown` and the reason `already_dispatched`, as does any later call. If it ends before its send, the overlapping call fails the same way it did and sends nothing, and a later call may try again. A call made from inside `parseInput`, `verify` or `resolveConnection` before the send cannot wait, so it fails at once with `CustomerActivityRefused` and no reason. That failure speaks only for the inner call: the outer one may still send, so do not rethrow it as the Activity's outcome. A call that one of those functions leaves running past the send fails like any other later call.
- It runs `parseInput`, which must throw for anything it does not expect, unknown keys included. The guard takes no command, provider URL or authorization flag from the payload, and it does not scan prompt text.
- It calls your verifier with the Namespace, Workflow ID, Run ID, Activity name, attempt number, `operationId`, the phase `authorization` and the abort signal. A standalone Activity has no Workflow ID. The verifier returns the approved binding or a fixed refusal reason.
- It compares the binding's Namespace and Activity name with the attempt, and its principal, `scope` (organization and environment) and `installationId` (execution location) with the adapter's options. It then re-checks the grant, the registration and the bound connection at its revision, with any billing intent, against `readSnapshot`.
- It asks your resolver for the local credential at that revision. `undefined` means there is no entry for the connection.
- It calls the verifier again with the phase `dispatch`, repeats the checks and refuses if the connection, revision or billing intent changed. Nothing is awaited between the last check and `send`.

Because the binding names a connection, `resolveCapabilities` must declare it, the receiver must verify it, and the snapshot's grant and connections must list it. Call the provider once per Activity execution. Every call in it would carry the same `idempotencyKey`, so a provider could answer a second request with the first one's result, and a claim keyed by `operationId` would refuse it. Put each provider request in its own Activity. After a `CustomerProviderRejection`, let the failure propagate and let Temporal retry, not the same attempt.

Your verifier must answer with the binding recorded when you admitted the operation, keyed by something it receives, such as the Workflow ID. Never answer with the current connection, revision, billing intent or principal. The guard keeps nothing between attempts, so it compares whatever you return with current authority: a verifier that returns the current binding lets an operation queued or refused before a new consent run under it. With the admitted binding, an operation admitted under the old revision stays refused after a new consent raises it, so admit it again.

A `readSnapshot` that throws is where the guard and the attempt differ: `currentAuthority()` answers `grant_revoked`, while the guard refuses with the retryable reason `authority_unreadable`.

| Failure type | Retried | Meaning |
| --- | --- | --- |
| `CustomerActivityUnavailable` | Yes | Refused for now: the verifier, resolver or snapshot could not answer, the session is stale, or the connection is offline or exhausted. Nothing was sent. |
| `CustomerActivityRefused` | No | Refused for good: for example a revoked grant, a changed revision, a wrong principal, scope or Namespace, an unknown connection or invalid input. Nothing was sent. |
| `CustomerProviderRejection` | As thrown | `send` threw `CustomerProviderRejection`, so the provider did not perform the request. |
| `CustomerProviderOutcomeUnknown` | No | The request may have been sent. It covers any other throw from `send`, including an abort, a verifier answering `already_dispatched` and a second provider call after one was sent. |

`customerActivityFailureTypes` holds those names, and a refusal carries its fixed reason as the only entry of the failure's `details`, except for a call made from inside another. Failures carry no cause and no text from your input, verifier, resolver or provider, so log what you need inside your own functions. Your Activity input and result are still recorded in History. Adapter refusals that happen before the Activity runs stay `WorkerAdmissionRefused`.

`send` receives the signal that Temporal cancellation, `cancel` and an aborted `drain` abort. An abort ends the attempt at once with an unknown outcome, and whatever `send` answers afterwards is discarded. Stop the request when the signal aborts, or it keeps running after the attempt has ended. Temporal cancellation reaches only an Activity that sends Activity heartbeats. An abort before the send cancels the attempt as usual.

### What revocation and a lost process guarantee for provider calls

A revocation that the snapshot or the `dispatch` verification reports stops the send. It does not recall a request already sent. Losing the grant stops the Worker, which asks running attempts to stop only after `shutdownGraceTime`, and an aborted request then reports an unknown outcome. The provider may still complete it.

The guard keeps no record between attempts. A final failure stops Temporal retrying only when Temporal receives it. After a process crash, a start-to-close or heartbeat timeout, or a lost or unrecordable completion, Temporal starts another attempt that cannot know whether the last one sent. Only two things prevent a second send then:

- **A durable claim**: record that this `operationId` is about to be sent, and send nothing from a later attempt that finds the record. There are two places to claim it.
- **Provider idempotency**: pass `idempotencyKey`, which is the same on every retry, to a provider that honors it, for as long as that provider keeps it.

Claim in the `dispatch` verification when a later attempt only needs to be refused: answer `already_dispatched` and the guard fails the attempt with `CustomerProviderOutcomeUnknown`. A verifier cannot return the earlier result, and a claim followed by a refusal, an abort or a lost answer also blocks later attempts, although nothing was sent. Claim as the first statement inside `send` when a later attempt should be able to return the stored receipt. Nothing runs between the guard's last check and `send`, so a guard refusal leaves no claim behind. In both places, release the claim before `send` throws a retryable `CustomerProviderRejection`, or the retry reports an unknown outcome.

### Keep a receipt in a local store

The [recovery example](examples/native-model-activity/recovery.ts) claims inside `send`, over `node:sqlite`. It is an example to copy and not part of any package. `createRecoverableSend` takes your store, your request and an optional read-only lookup, and returns the guard's `send`. Return the connection's `scope`, `id` and `revision` as `connection` on the credential your resolver returns.

A record names the `operationId`, which is also the provider key, the Namespace, the scope, the Activity name, the connection at its revision and a digest of the input. An attempt whose identity differs in any of them sends nothing and fails with `CustomerProviderOutcomeUnknown`, because the recorded request may have been sent, and the record does not change. The digest is over `JSON.stringify` of the parsed input, so a new build that orders or defaults its fields differently counts as a different input.

| State | Set when | What a later attempt does |
| --- | --- | --- |
| No record | Nothing has claimed the request, or a provider rejection released the claim | Claims it and sends, unless a retry check has closed the `operationId`, when it sends nothing and fails with a `CustomerProviderRejection` that is not retried |
| `claimed` | An attempt is about to send, is sending or was lost | Looks the request up if the provider offers a lookup, and never sends. With no receipt it fails with `CustomerProviderOutcomeUnknown`, and marks the record `uncertain` |
| `completed` | A receipt was stored | Returns that receipt and sends nothing, once the guard has allowed the attempt |
| `uncertain` | The request may have reached the provider, and no receipt is known | Sends nothing and fails with `CustomerProviderOutcomeUnknown` |

Any error from the request other than a `CustomerProviderRejection` leaves its outcome unknown. A lookup that finds nothing does too, because the request may still be in flight. A response that arrives after a record was settled does not change it, even from a request that was still in flight when another attempt marked the record. Only your own code can move `uncertain` to `completed`, with `reconcile`, after your own lookup finds the receipt. If the claim cannot be written, that attempt sends nothing and fails with a retryable `CustomerProviderRejection`, which says nothing about earlier attempts, so read the record. A grant or a connection revoked after a receipt was stored means a later attempt does not return it: the guard refuses the attempt, a revoked grant also stops the Worker, and the record stays for you to read.

A record can stay `claimed` with no attempt left to settle it: the Worker was lost on the last attempt, the Workflow closed while the Worker was down, or the store could not be written after the provider answered. Once no attempt of that operation can still be running, call `abandon`, which moves it to `uncertain`. From there you can `reconcile` it or accept a duplicate payment. Abandoning a claim that is still in use discards its receipt.

A completed Activity and a provider effect are separate facts. Temporal records whether the Activity's result reached it, and the store records what one host knows about the request. A `completed` record can belong to a Workflow that failed or was cancelled, and a failed Activity says nothing about whether the provider performed the request. Neither gives an exactly-once effect.

The store protects only what can read it:

- It covers processes on one host that share one file on a local disk. A Worker on another machine cannot see a claim, and can send the request again.
- Network filesystems are unsupported.
- Losing the file, or restoring an older copy, loses the protection.
- A record must outlive every possible retry of its operation, so do not delete records, including the closed `operationId`s in `superseded`, while Temporal can still run the Activity.
- A record covers one Run, because the `operationId` includes the Run ID. A Workflow reset to a point before the Activity's result was recorded, even while the Activity is pending, a Workflow retry policy and Continue-as-New each start a new Run that finds no record and can send again, without `assertRetryAllowed` or `acceptDuplicatePayment`. Give Workflows that pay no retry policy, and check the earlier record before you reset one.
- It holds the identity and the provider receipt, never a credential or the input.

To run a request again, start a new operation under a new Workflow ID, which gives it a new `operationId` and provider key. Leave the old record as it is. `assertRetryAllowed` refuses while the old record is `claimed` or `completed`, and allows an `uncertain` one only with `acceptDuplicatePayment`, because the first request may have been performed. It takes the `operationId` of the earlier attempt, so keep that with what you admitted, for example from your verifier. Make this check once the earlier Workflow has closed. A closed Workflow can still have an attempt running that has claimed nothing, so when there is no record the check also closes that `operationId` to later claims. Calling it again gives the same answer.

The [recovery test](../fixtures/temporal/customer-recovery.test.ts) kills a Worker process at each of these points against a fake provider.

### Stopping

`status().stopReason` says why a Worker stopped, and `untilStopped()` resolves then. Calling `startWorker` again creates a new Worker and a new registration. Repeated calls to `startWorker` and `stopWorker` are safe.

| Stop reason | Cause | Running Activities keep authority |
| --- | --- | --- |
| `requested` | `stopWorker` or `drain` | Yes |
| `worker_stopped` | The SDK shut the Worker down, for example on `SIGTERM` | Yes |
| `worker_draining` | The receiver is draining the registration | Yes |
| `worker_failed` | The SDK Worker failed or could not be created | No |
| `start_failed` | Capability resolution or registration failed | None are running |
| `grant_revoked`, `grant_principal_mismatch`, `grant_scope_mismatch` | The grant no longer covers this Worker | No |
| `registration_missing`, `worker_not_active`, `generation_changed`, `scope_changed`, `installation_changed` | The registration was removed, superseded or changed | No |
| `heartbeat_stale` | No heartbeat was accepted, or the record was not seen, for longer than the freshness window | No |
| `heartbeat_rejected` | The receiver rejected a heartbeat for any code but `stale_sequence`, which only marks a resent or overtaken report | No |
| `invalid_heartbeat_response` | A heartbeat answer does not satisfy the contract, including another version | No |
| `authority_unreadable` | `readSnapshot` threw and no read has succeeded for a whole freshness window, or it threw at the read made right after registration, before the SDK Worker exists | No |

A `readSnapshot` that throws grants nothing: a task that arrives then fails with the retryable refusal, and `currentAuthority()` is refused with `grant_revoked`, because the contract has no reason for an unreadable snapshot. An unanswered heartbeat stops nothing until the freshness window ends, and then it stops the Worker even if the latest read threw. The reason is `authority_unreadable` when no read has succeeded for a whole window either, as when the whole receiver is unreachable, and `heartbeat_stale` when a read succeeded within it.

`stopWorker`, `drain` and an SDK shutdown stop taking tasks, withdraw eligibility at once and wait for running Activities. After `shutdownGraceTime`, the SDK cancels them. A revocation removes their authority, so call `currentAuthority()` before each step that spends it. An Activity that ignores cancellation can delay shutdown indefinitely.

Cancellation is cooperative. Temporal cancellation, `cancel(operationId)` and an aborted `drain` signal abort `attempt.signal`. An attempt that ends with that abort after `cancel` or `drain` fails with a retryable `WorkerAttemptCancelled`. Any other failure the Activity throws passes through, so its retry policy still applies. Temporal delivers its own cancellation only to an Activity that sends Activity heartbeats. Those are separate from the adapter's Worker heartbeats, which only report liveness to your receiver.

### Losing the Temporal connection

The SDK has no event for a lost connection, so a ready Worker asks the service for its system information every five seconds, and gives up on a request after five more. While it goes unanswered, `status().state` is `disconnected`, `localPermission()` returns `disabled` and heartbeats report `busy`. The Worker keeps running, and running Activities keep their authority. It becomes `ready` again when the service answers. A heartbeat has no field for local permission, so a receiver stops selecting this Worker only when it records the new `localPermission()`. A fatal Worker error stops the Worker with `worker_failed`.

Namespace and Task Queue names must satisfy the contract: a run of 40 or more letters, digits, `-`, `_`, `+`, `/` or `=` is treated as a credential and refused. The [customer Worker fixture](../fixtures/temporal/customer-worker.test.ts) runs this adapter with an in-memory receiver against a local server.

### Worker conformance

The [Worker contract](https://www.npmjs.com/package/@lostgradient/backchannel) publishes a conformance kit, `@lostgradient/backchannel/worker-testing`, with 12 scenarios. The kit tests a receiver against its own fake engine, so a plain run says nothing about Temporal. `pnpm test:customer-worker` runs it bridged instead: it installs the packed `sempiternal-web` archive outside the workspace, and each dispatch the receiver accepts starts a Workflow whose Activity the packed adapter polls. That Activity calls the kit's `start`. The command builds the Temporal server once, before any test starts its time limit, and every test in it runs that binary. Set `TEMPORAL_NATIVE_EXECUTABLE` to run a binary you already have instead. The [test](../fixtures/temporal/customer-worker-conformance.test.ts) and its [receiver double](../fixtures/temporal/customer-conformance-receiver.ts) run nightly against release 0.5.0 of the contract.

Read the result with that split in mind. Pairing, resume and registration ownership come from the receiver double: the adapter has no pairing and never resumes a generation. A pass does not show that the receiver you write has them. The kit also registers and reports heartbeats itself, so the adapter enrolls in a second in-memory receiver, and a kit-side revocation revokes that grant too. The adapter's own enrollment is covered by the [customer Worker test](../fixtures/temporal/customer-worker.test.ts).

| Scenario | The adapter performs | The receiver performs | How Temporal differs |
| --- | --- | --- | --- |
| `pairing-once` | The one accepted dispatch. | Pairing, and refusal of a repeated claim or start. | Temporal has no pairing. |
| `simultaneous-claims` | The winner's dispatch. | One admitted identity, and refusal of the other's status read and registration. | Temporal has no pairing. |
| `session-replacement` | The current generation's dispatch. Its own session stops when the receiver supersedes it. | Supersession, and refusal of old heartbeats and old-generation dispatch. | A Temporal Task carries no generation, so refuse an old one before you schedule. |
| `stale-heartbeat` | The dispatch after the late heartbeat. | Refusal of replayed and reordered heartbeats, and of dispatch past the freshness window. | An adapter whose own record goes stale stops. It needs a restart, not a late heartbeat. |
| `lost-response` | The current generation's dispatch. | The committed claim, a new generation for a repeated registration and refusal of a retransmitted heartbeat. | The adapter never reuses a heartbeat sequence. |
| `transient-disconnection` | The dispatch after the resume. | Resume, keeping the generation and sequence. | The adapter never sends `resumeGeneration`. |
| `exact-reconnection-identity` | The dispatch after the exact resume. | Resume for only the same Worker echoing the live generation. | The adapter never sends `resumeGeneration`, so a restart takes a new generation. |
| `engine-refuses-admission` | The later, admitted dispatch. | Asking the engine before it schedules anything. Here the kit's engine answers. | A refusal by the adapter's own admission is a retryable `WorkerAdmissionRefused` failure, which Temporal redelivers under the retry policy. |
| `revocation-during-admission` | Nothing: no dispatch reaches it. | Reading authority again after admission, and refusal of dispatch, registration and heartbeat. | The adapter also reads authority again before each Activity starts. |
| `revocation-during-execution` | The running attempt's `currentAuthority()` refuses, and the adapter stops taking tasks. | The revocation, and refusal of the next heartbeat. | Revocation does not cancel the running Activity at once. It has to ask. |
| `cross-principal-refusal` | The owner's dispatch, under the principal in its options. | Registration, heartbeat and revocation ownership, and refusal of a foreign principal or scope before it schedules. | A Task carries no principal the adapter trusts. Without the receiver's check, foreign work runs. |
| `redaction` | It runs the failing Activity and records the failure that Activity throws. | Refusal of malformed and secret-shaped input, and summaries without credential handles. | The adapter passes an Activity's own error through to History, so your Activity must replace it. |

Two controls switch off one receiver check each, registration ownership and the dispatch principal, and require `cross-principal-refusal` to fail. The same file also shows that an operation bound to one installation is refused on another's queue before any credential lookup, and that a retry after a server restart, while the provider has accepted a request and not answered, sends no second request. The [recovery example](examples/native-model-activity/recovery.ts) provides that, not the adapter: the retry records the outcome as `uncertain`.

### Versions, turning off and rolling back

The adapter in `sempiternal-web@0.2.5` works with Worker contract version 1 from `@lostgradient/backchannel` 0.5.0 and Temporal TypeScript SDK 1.26.0, including `@temporalio/worker` and `@temporalio/workflow`. Pin those exact versions. A registration or heartbeat answer with another contract version is refused.

The adapter is opt-in, so turning it off is a change to your own process. Call `stopWorker`, stop calling `createTemporalWorkerAdapter` and remove the `sempiternal-web/server/worker` import. To keep running the Activities without a receiver, register them on an ordinary SDK Worker. Take `createCustomerActivityGuard` out of them first, because it refuses a call outside an adapter attempt. Nothing admits or authorizes a task on that Worker, including tasks already waiting on the queue.

Drain before you upgrade the adapter, the SDK or your Activity code. Call `stopWorker` and wait for it to resolve before you end the process, or call `drain` with a context whose `signal` bounds the wait and aborts running attempts when it fires. An aborted provider call reports an unknown outcome, so reconcile it before you send it again. Tasks scheduled while no Worker polls stay queued until one does or their Temporal timeout expires. See [Stopping](#stopping).

To roll back, drain, remove the imports listed below, then install the previous release:

```sh
npm install --save-exact sempiternal-web@0.2.4
```

Release 0.2.4 has no `sempiternal-web/server/worker` entry. Rolling back loses:

- The Worker adapter, `currentWorkerAttempt` and the provider-call guard. An import of the entry fails with `ERR_PACKAGE_PATH_NOT_EXPORTED`.
- `createCustomerOperationRouter` from `sempiternal-web/server`, so you cannot start, wait for or cancel an operation through it. Workflows it already started stay in Temporal and run your Workflow code.
- Revision 2 semantic capture, including `receiverVersions` and `nativeSemanticModelDispatchIdentity`. Producers emit revision 1.
- The `UNKNOWN_OUTCOME` report for a command Temporal had accepted when access was withdrawn or the deadline passed. 0.2.4 can report such a command as rejected or never sent, so reconcile before you send it again.
- The `@lostgradient/backchannel` dependency. Declare it yourself if your code imports it, as a receiver does.

## Route operations to customer Workers

`createCustomerOperationRouter` from `sempiternal-web/server` starts an operation the host has registered, on the Task Queues that registration names, and waits for or cancels that exact Run. It runs over an installed `OperationExecutor`, so your `RequestContext` authorizes each call, and it loads without `@temporalio/worker`.

```ts
import {
  createCustomerOperationRouter,
  type CustomerOperationBinding,
  type CustomerOperationRequest,
  type OperationExecutor,
  type RequestContext,
} from 'sempiternal-web/server';

export async function charge(
  executor: OperationExecutor,
  context: RequestContext,
  binding: CustomerOperationBinding,
  key: string,
  // Your durable store: insert this under the Namespace and Workflow ID only if
  // nothing is there, read it back, and say whether it holds exactly this.
  admit: (
    namespace: string,
    workflowId: string,
    admitted: Readonly<{
      request: CustomerOperationRequest;
      binding: CustomerOperationBinding;
    }>,
  ) => Promise<boolean>,
) {
  const router = createCustomerOperationRouter({
    executor,
    registrations: [
      {
        operation: 'charge',
        version: 1,
        namespace: 'default',
        workflowType: 'customerOperationWorkflow',
        activityName: 'charge',
        workflowTaskQueue: 'operations',
        activityTaskQueue: 'payments',
        scheduleToStartTimeout: 60_000,
        scheduleToCloseTimeout: 300_000,
        executionTimeout: 600_000,
      },
    ],
  });
  const request: CustomerOperationRequest = {
    operation: 'charge',
    version: 1,
    namespace: 'default',
    key,
    arguments: [{ amount: 5 }],
  };
  const workflowId = router.workflowId(request, binding);
  if (!(await admit(request.namespace, workflowId, { request, binding })))
    return { status: 'conflict' } as const;
  const started = await router.start(request, binding, context);
  if (started.status !== 'started') return started;
  return router.wait(started.receipt, context);
}
```

### What the host registers and binds

A registration is trusted local configuration. It fixes the Namespace, the Workflow and Activity pair, the two queues (which may be the same) and three timeouts in milliseconds, where `scheduleToStartTimeout` is less than `scheduleToCloseTimeout`, which is less than `executionTimeout`. Raise `version` when you change a registration, keep every version of one operation in one Namespace, and keep a version registered while you still hold its receipts. A request can name only an operation, a version and a Namespace. It cannot name a queue, a Workflow or an Activity, and an unregistered or unexpected field is refused before anything is sent.

Choosing a queue grants no access. Any process that can reach the Namespace can poll a queue, and Workers on one queue are interchangeable to Temporal. Restrict who can connect with your Temporal server's own authorization, and authorize the work where it runs, as [the guard before each provider request](#authorize-each-provider-call) does. The router never moves work to another queue or Namespace.

The host passes the `CustomerOperationBinding` apart from the request: the principal, scope, installation or eligible group, provider connection reference and revision, billing intent and grant revision it approved. The binding takes part in the conflict check and never enters Workflow input or History. A Worker's session generation is not part of it, so a restarted Worker does not turn a repeat into a conflict. The router does not enforce the binding on the Worker.

The Workflow receives one `CustomerOperationWorkflowInput`, holding the registered Activity name, queue and timeouts beside your business arguments. The [sample Workflow](../fixtures/temporal/customer-routing-workflow.ts) runs that Activity. Arguments are JSON values and are recorded in History, so encode them with a Payload Codec or pass references when they are sensitive. The customer adapter above hosts Activities only, so run the Workflow on your own Worker: it can then report `unavailable` while the customer's Worker is offline. The host's `authorize` must allow `workflow.start`, `workflow.describe`, `workflow.result` and `workflow.request-cancellation`.

### Repeats, receipts and results

The host chooses a UUID `key` once per operation and repeats it on every retry. The Workflow ID is derived from the operation, the binding's scope and that key. The request ID is derived from the Workflow ID, the registration version, the binding and the arguments, and carries a fixed prefix that tells the router's starts from others. Nothing is stored by the router.

A customer Worker can claim the Activity, and ask your [verifier](#authorize-each-provider-call) about it, before `start` returns. So record what you admit before you start: the operation, the registration version, the binding and the arguments, under the Namespace and `router.workflowId(request, binding)`, which sends nothing. Insert the record only if none exists, never replace it while you or Temporal still hold the Workflow, then read it back and call `start` only if it holds exactly what you are about to pass. Otherwise treat the request as a conflict.

Your verifier answers from this record, so keep the operation, version and binding readable: a digest cannot give them back. Only the arguments may be kept as a digest, and then a retry needs the original arguments from you. The recorded operation and version find the registration, which gives the verifier's `activityName`. The key of the record gives its `namespace`, and the binding's `providerConnection` is its `connection`.

The router cannot make this check for you. It stores nothing, so it answers `conflict` only once a Run exists. When the first attempt left none, after a crash or a refused start, it would start a changed request while your verifier still answered with the recorded binding, and two concurrent requests under one key can do the same. Retry with exactly what you recorded. To run changed work, admit it as a new operation under a new key, once you know the first did not run.

A verifier that has no record must throw, which the guard reports as `verifier_unavailable` and Temporal retries. Do not answer with a refusal: no reason means "not recorded yet", and one that is not retried ends the operation.

| `start` status | Meaning |
| --- | --- |
| `started` | The receipt names the Run of this request, whether this call or an earlier one started it. A lost start response is recovered from Temporal. |
| `conflict` | The Run under this key was started for different arguments, binding or version. No second Run is created. |
| `unresolved` | The start could not be confirmed, the Workflow has moved to a later Run, or something other than the router started the Run that holds the Workflow ID. Repeating the same call is safe, but only an unconfirmed start can clear. The other two answer `unresolved` every time for as long as Temporal retains the Run, so bound your retries and inspect the Workflow. |

A `CustomerOperationReceipt` holds `operation`, `version`, `namespace`, `workflowId`, `runId` and `requestId`, and no argument or binding. The request ID is a digest of them, so treat a receipt as confidential if the arguments are easy to guess. `wait` and `cancel` use exactly the receipt's Run. The router does not authenticate a receipt: it acts on whatever Run a receipt names in a registered Namespace, so keep receipts on the host and do not accept one from a caller.

Protection against repeats ends with Temporal's retention. Once retention deletes a closed Workflow, the same key starts a new Run. Keep your own record if a key can come back later than that.

| `wait` status | Meaning |
| --- | --- |
| `completed` | The encoded Workflow result. |
| `unavailable` | No Worker claimed the registered Activity's pending attempt within `scheduleToStartTimeout`. This is final: a Worker that returns later does not receive the job. It does not prove that nothing was sent, because the lapsed attempt may be a retry of one that ran. |
| `failed`, `canceled`, `terminated`, `timed-out` | How the Run closed. A failure's content is left in History, where `workflow.result` can read it. |
| `pending` | This wait ended first, by its own timeout, the host's operation timeout or your signal. Wait again. |
| `unresolved` | The Run was continued as a new Run, or Temporal no longer has it. |

`cancel` answers `requested` once Temporal acknowledges the request, which a closed Run ignores. Cancellation is cooperative, so `wait` for the close. `unresolved` means the acknowledgement was lost or Temporal no longer has the Run. Calling `cancel` again is safe, but cannot find a Run Temporal no longer has. Authorization and invalid-input failures throw `TemporalOperationError`.

The [routing test](../fixtures/temporal/customer-routing.test.ts) runs two Workers on separate queues against a real server.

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

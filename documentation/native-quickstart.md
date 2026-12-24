# Native Temporal OSS quickstart

Install Sempiternal into a clean npm project. Run a TypeScript Workflow on a disposable local Temporal Server, inspect its exact Run, capture one Activity observation, and recover a pending approval after replacing the Worker. The walkthrough needs no cloud infrastructure, model service, or billing account.

## Install from npm

Use Node `26.13.1` on macOS or Linux, x64 or ARM64. The example installs Sempiternal `0.2.5` and Temporal TypeScript SDK `1.26.0`. npm installs the native server package for your platform. For WSL, run the commands inside your Linux distribution. [WSL setup](release-notes.md#windows-development-with-wsl-2)

Run these commands in a shell with the Sempiternal checkout open.

```sh
source_dir="$PWD/documentation/examples/native-quickstart"
demo=$(mktemp -d)
cp "$source_dir/run.ts" "$source_dir/workflow.ts" "$demo/"
cd "$demo"
npm init -y
npm pkg set type=module
npm install --ignore-scripts \
  sempiternal@0.2.5 sempiternal-mcp@0.2.5 sempiternal-web@0.2.5 \
  @temporalio/activity@1.26.0 @temporalio/client@1.26.0 \
  @temporalio/worker@1.26.0 @temporalio/workflow@1.26.0
./node_modules/.bin/sempiternal help workflow describe
node run.ts
```

The example starts Temporal on an available loopback port and shuts it down on exit. The output confirms that the read-only grant can describe the Run and cannot submit the approval, records an accepted approval receipt, confirms recovery after Worker replacement, and correlates one metadata observation with the exact Run. The initial Worker accepts the Update while a demo Signal holds it pending. After Worker shutdown, the example takes a fresh operator context, polls the same Update, sends the Signal, and verifies the terminal decision and History through the SDK.

## Connect the operator tools to an existing cluster

Use an approved non-production namespace and the cluster's supported credentials. Use a named profile outside the repository. Replace the sample address, namespace, and path. The credential path below is relative to the profiles file.

```json
{
  "profiles": {
    "oss-demo": {
      "address": "temporal.example.com:7233",
      "namespace": "sandbox",
      "tls": true,
      "bearerTokenFile": "credentials/sandbox.jwt"
    }
  }
}
```

From the same isolated npm project, check connectivity and describe a known exact Run:

```sh
cli=./node_modules/.bin/sempiternal
"$cli" doctor --profiles-file /absolute/path/to/profiles.json --profile oss-demo
"$cli" workflow describe --profiles-file /absolute/path/to/profiles.json \
  --profile oss-demo --workflow-id WORKFLOW_ID --run-id RUN_ID
```

Use a credential with read access to that namespace. A successful doctor check is connection evidence. A successful Describe verifies access for that read. The profile selects the endpoint and namespace; the server or an authenticated gateway enforces permissions. For mTLS or OIDC, use the corresponding [profile settings](../cli/README.md#connection-profiles-and-doctor). Use separate grants for writes and keep upstream credentials on the host that uses them. The included `run.ts` always starts its own disposable server and uses an in-process authorization policy for the permission example.

## Adapt instrumentation and recovery to your Workflow

The [sample Activity](examples/native-quickstart/run.ts) opts into metadata capture and uses `activityInfo()` to correlate the event with its Run. The sample receiver holds observations in memory. For an actual Worker, keep the exporter in the Worker host and enable it only with an authorized receiver. [Worker instrumentation and transport](native-temporal-sdk-extension.md#configure-a-worker-side-producer)

Treat an accepted approval as pending. Persist the connection, namespace, Workflow ID, Run ID, and Update ID before dispatch. After a disconnect or timeout, poll the **same Run and Update ID**. Read the completed outcome and verify application state before reporting success. The sample's `releaseApproval` Signal belongs to its own Workflow. Use the Update and recovery contract registered by your application. [Native command and recovery guide](native-temporal-adapter.md#execution-and-command-identity)

This example uses the native Temporal TypeScript SDK. For a Corvidae integration, use the examples once its adapter and command contracts are verified for the target version. [Integration scope](integration.md)

## Run a native model Activity with a Worker-local key

This separate example uses a standard Temporal Worker and an ephemeral HTTP provider on loopback. The Workflow carries an opaque account reference, an operation ID, and the fixture input `hello`. The Activity selects an allowlisted account and resolves its key from Worker memory. The provider returns one bounded, opaque receipt. The runner enables the metadata producer with an in-memory sink.

Use Node `26.13.1` and pnpm `12.21.0` for the checkout. Pack the updated web package, then install it in an isolated npm project alongside the pinned Temporal SDK packages.

```sh
source_dir="$PWD/documentation/examples/native-model-activity"
demo=$(mktemp -d)
pnpm --filter sempiternal-web build
pnpm --dir packages/web pack --pack-destination "$demo"
cp "$source_dir/"*.ts "$demo/"
cd "$demo"
npm init -y
npm pkg set type=module
npm install --ignore-scripts ./sempiternal-web-*.tgz \
  @temporalio/activity@1.26.0 @temporalio/client@1.26.0 \
  @temporalio/worker@1.26.0 @temporalio/workflow@1.26.0
node run.ts
```

After installation the runner works offline. It generates its own disposable fixture key and starts both servers on random loopback ports. Expect a JSON object containing a `receipt_…` string, `"providerCalls":1`, and `"observations":1`. The Workflow allows one Activity attempt with a ten-second start-to-close timeout and a two-second heartbeat timeout. The Activity sends empty heartbeats for cancellation and aborts its HTTP request after five seconds or when Temporal cancels the Activity.

To adapt the pattern to a real provider, configure the provider URL and account allowlist on the Worker, resolve credentials from a Worker-local secret store, and implement that provider's request and receipt contract. Model API requests can incur charges. The bundled runner uses the loopback provider.

To record what boundary a direct call met, give `createModelActivities` an `acceptRevisionTwo` callback. A receiver that reads revision 2 then gets an event with no gateway claim.

## Mediate a model call through your own gateway

Mediation is opt-in: it sends inference to a model gateway you configure instead of to the provider. [`mediated.ts`](examples/native-model-activity/mediated.ts) holds the Activities and [`mediated-workflow.ts`](examples/native-model-activity/mediated-workflow.ts) the Workflow. You select it by registering `createMediatedModelActivities`, which has its own Activity names and takes no provider key, so a mediated call cannot fall back to a direct one. There is no standalone runner and no package export. The only gateway here is a **simulated** one, [`mediated-gateway-double.ts`](../fixtures/temporal/mediated-gateway-double.ts): its request paths, receipt layout and HMAC are stubs, not a protocol to build against. Run it from a checkout.

```sh
pnpm --filter sempiternal... build
pnpm --filter @temporal-toolkit/temporal-fixture exec tsx --test mediated-model.test.ts
```

The Workflow carries an account reference, an operation ID and an `inputRef`. The Worker resolves the input, the gateway credential and the endpoint, so none of them enters History. The example discards the model's output. An application that needs it stores it outside History and returns a reference.

Your host supplies two things. A `GatewayRequester` speaks your gateway's protocol, and a `verifyReceipt` function authenticates a raw receipt. A gateway can stand behind this example if it gives you:

- **An authenticated identity**: the Worker can establish which gateway stated a receipt.
- **A receipt bound to the key**: the receipt names the request key, the connection and the outcome, under that same authentication.
- **One dispatch per key**: a repeated key returns the first receipt and calls no provider again.
- **Lookup by key**: a read that dispatches nothing returns the receipt once the call has settled.

The request key is a hash of the account reference, Namespace, Workflow ID, Run ID and `operationId`, and the event's `observationId` is the same value. Given an `acceptObservation` callback, a dispatch emits a provisional `started` event. A verified receipt, or a refused connection, commits it. A new Run, including a reset or Continue-As-New, has a new key, so your gateway will admit it as a new call. A receipt's record ID goes into the event's evidence, where a run of 40 or more letters, digits, hyphens or underscores is refused and the event is lost.

| What happened | What the Workflow does |
| --- | --- |
| The requester answered `sent: false` | Fails with `ModelGatewayUnavailable` |
| A verified receipt reports a denial | Fails with `ModelGatewayDenied` |
| A verified receipt reports success or failure | Returns it with `verdict: 'verified'` |
| Lost, cut, late or unverifiable response | Looks the key up, up to three times |
| Cancellation before dispatch | Ends as Canceled: nothing was sent, so there is no lookup and no event |
| Cancellation after dispatch | Stops waiting, looks the key up and returns the outcome |
| No verified receipt after the lookups | Returns `status: 'unresolved'` and commits no event |

### Gateway enforcement and Worker reports

A gateway enforces a policy because the provider credential stays with it: a request it refuses never reaches the provider. The Worker's event enforces nothing. It is telemetry from the process that made the request, sent after the fact, and it can be wrong, late or missing. The Worker names a gateway in `senderClaim` only after a receipt verifies, and a receiver still reads that name as unverified, because `verifySemanticGatewayClaim` compares it with the identity the receiver authenticated for the event's producer, which is the Worker. Mediation also binds nothing a Worker does outside it: a Worker that holds its own provider key can still call the provider directly.

## Run a native model Activity on a ChatGPT plan

This opt-in example calls OpenAI's Responses API from a native Temporal Activity and bills a person's ChatGPT plan. Sign-in, renewal and account selection stay on a Worker you control. A call that cannot use the plan stops visibly and never moves to a paid key. [`subscription.ts`](examples/native-model-activity/subscription.ts) holds the Activity and its host policy, [`subscription-workflow.ts`](examples/native-model-activity/subscription-workflow.ts) the Workflow, and [`subscription-run.ts`](examples/native-model-activity/subscription-run.ts) a runner.

The issuer and the provider in the runner are **simulated**. The issuer is `createExampleHost` from `@lostgradient/chatgpt-sign-in/testing`, and the provider is a loopback server. No ChatGPT account or live authorization is involved, and there is no live-account mode.

Run these commands in a shell with the Sempiternal checkout open. The two sign-in packages are pinned exactly.

```sh
source_dir="$PWD/documentation/examples/native-model-activity"
demo=$(mktemp -d)
cp "$source_dir"/subscription*.ts "$demo/"
cd "$demo"
npm init -y
npm pkg set type=module
npm install --ignore-scripts \
  sempiternal-web@0.2.5 \
  @lostgradient/chatgpt-sign-in@0.1.0 @lostgradient/model-connections@0.1.0 \
  @temporalio/activity@1.26.0 @temporalio/client@1.26.0 \
  @temporalio/worker@1.26.0 @temporalio/workflow@1.26.0
node subscription-run.ts
```

It prints one line with the response ID, one plan request and zero metered requests. The Workflow carries only `{ connectionId, revision, selectionId }`, an operation ID and the fixed input. The Worker maps that reference to its stored connection and the person's billing selection, so the account subject, email, client ID, endpoint and tokens never enter History. The example discards the model's output and returns the provider's response ID. The Activity emits revision 2 metadata events only when the host passes `acceptObservation`, a receiver's intake, to `createSubscriptionActivities`. The runner passes none, so following these commands emits no event. With a receiver, the Activity emits a provisional `started` event before the request, then `succeeded` or `failed` under the same observation ID. An unknown outcome commits nothing, and a refusal before the request emits nothing.

### Supported context

OpenAI offers [plan usage in open-source and locally hosted apps](https://developers.openai.com/siwc/token-sharing-open-source). Paid or remotely hosted apps must ask OpenAI first. The pages, read in December 2026, do not say whether an unattended process may use a plan, so the example declares only a user's own installation with a person present. Check OpenAI's terms and its [current overview of Sign in with ChatGPT](https://developers.openai.com/siwc/quickstart) before you rely on anything else. [Sign-in](https://developers.openai.com/siwc/token-sharing-open-source/sign-in) asks for the scopes `offline_access resource.invoke chatgpt.tokens.use.direct` with the resource `https://api.openai.com/v1`.

### Outcomes

The Activity has one attempt, with a 30-second start-to-close timeout and a two-second heartbeat timeout. Every failure it reports is a non-retryable `ApplicationFailure` with fixed text, no cause and one fixed reason in `details`.

| Condition | Failure type | Workflow |
| --- | --- | --- |
| Signed out, expired login, plan not granted, or HTTP 401 | `ModelReauthorizationRequired` | Paused |
| Permission suspended by the host | `ModelPermissionSuspended` | Paused |
| Quota exhausted | `ModelQuotaExhausted` | Paused |
| The connection changed since the reference was made | `ModelConnectionStale` | Failed |
| A different account is signed in | `ModelAccountChanged` | Failed |
| Renewal failed but the account is still signed in | `ModelAuthorizationUnavailable` | Failed |
| The connection ID is not configured | `UnknownModelAccount` | Failed |
| An input other than `hello`, or any other refusal before the request | `ModelAdmissionRefused` | Failed |
| Lost or malformed response | `ModelOutcomeUnknown` | Failed |
| Any other provider failure, including an incomplete response or a streamed `error` event | `ModelRequestFailed` | Failed |

The reason for a refusal that only the account can explain, such as a signed-out account or an unreadable credential store, is the account's state. A response counts as lost or malformed when it ends without a terminal event, has no usable `resp_` ID, passes 1,000,000 bytes or has not finished when the Activity aborts its request after 20 seconds. Quota is exhausted when an HTTP 429, or a `response.failed`, `response.incomplete` or `error` stream event, states the code `subscription_sharing_usage_limit_exceeded`. A 429 or stream event without it fails as `ModelRequestFailed`.

Any failed request, including one you cancel while it is in flight, spends the selections that existed then, on every connection that shares the ledger. An earlier reference is refused until the person makes a new one. A Worker that dies during a call leaves a Temporal timeout instead of one of these failures: the Workflow fails, and whether the provider received the request is unknown.

### Pause and resume

A paused Workflow stays open and answers the Query `subscriptionCallStatus` with `paused` and the reason. The only way to resume it is the Update `resumeModelCall` with a new reference. Fix the cause first, then record a new selection on the Worker with `select()`, then send the Update:

```ts
const reference = await connection.select();
await handle.executeUpdate('resumeModelCall', { args: [reference] });
```

The Update is refused when the Workflow is not paused, when the reference names another connection, when it is malformed, and when its `selectionId` was already used. The Workflow never looks for another connection or selection on its own.

A connection has one current selection, which serves every Workflow on it. `executeUpdate` returns before the resumed call is admitted, and a call whose reference has been superseded or spent does not pause: its Workflow fails with `ModelAdmissionRefused`, with the reason `selection-mismatch` or `selection-blocked`. So after fixing the cause, call `select()` once and send that one reference to each paused Workflow on the connection, one at a time. Wait until a Workflow completes before you resume the next. If it pauses again, stop, fix the cause and make a new selection. Do not call `select()` while a resumed or newly started call may still be waiting for admission.

Sign in again only while no call is in flight on that connection, and await the bridge's `settled()` before you resume. Version 0.1.0 of the sign-in package has a known race when a renewal overlaps a new sign-in. For the same reason, and because renewal is shared only within one process, one Worker process owns each connection.

### Use a real account

The example keeps everything in memory. A host replaces these before it can use a real account:

- **Issuer transport**: pass `fetch` in place of the simulated issuer's `fetch`.
- **Loopback listener**: use `startLoopbackListener` from `@lostgradient/chatgpt-sign-in/loopback-listener`, and open the authorization URL in the system browser. Never log that URL.
- **Credential store**: supply durable, protected storage for tokens and pending sign-ins.
- **Host policy**: keep the connection, its revision, the selection and the suspension durably, and one generation counter and blocked generation for the principal and workspace, shared by every connection (the example's `createSelectionLedger`). A lost blocked generation readmits a spent selection.
- **Base URL and model**: point at `https://api.openai.com/v1` and a model your plan offers.

## Use a Corvidae Operative agent on the same plan connection

The model call in the plan example can be a [Corvidae Operative](https://github.com/stevekinney/corvidae) agent. The Workflow, the ChatGPT account, the billing selection and the pause and resume contract stay those of the [plan example](#run-a-native-model-activity-on-a-chatgpt-plan). [`activities.ts`](examples/operative-model-activity/activities.ts) registers the same Activity name, `invokeSubscriptionModel`, so [`subscription-workflow.ts`](examples/native-model-activity/subscription-workflow.ts) runs unchanged, and [`run.ts`](examples/operative-model-activity/run.ts) is a runner. The plan example does not need Operative.

As there, the issuer and the provider are **simulated**. No ChatGPT account, live authorization or live-account mode is involved. Everything installs from npm. Run these commands in a shell with the Sempiternal checkout open. The two folders stay side by side, because the Operative Activity imports the plan example's connection.

```sh
source_dir="$PWD/documentation/examples"
demo=$(mktemp -d)
mkdir "$demo/native-model-activity" "$demo/operative-model-activity"
cp "$source_dir"/native-model-activity/subscription*.ts "$demo/native-model-activity/"
cp "$source_dir"/operative-model-activity/*.ts "$demo/operative-model-activity/"
cd "$demo"
npm init -y
npm pkg set type=module
npm install --ignore-scripts \
  sempiternal-web@0.2.5 \
  @lostgradient/operative@0.20.0 @lostgradient/operative-openai@0.20.0 \
  @lostgradient/chatgpt-sign-in@0.1.0 @lostgradient/model-connections@0.1.0 \
  @temporalio/activity@1.26.0 @temporalio/client@1.26.0 \
  @temporalio/worker@1.26.0 @temporalio/workflow@1.26.0
node operative-model-activity/run.ts
```

It prints one line with the agent run ID, one plan request and zero metered requests. npm also installs Weft, because Operative depends on it. The example imports neither Weft nor Bureau, and no Sempiternal package depends on either or on Operative.

The connection comes from `createOpenAIResponsesConnection` in `@lostgradient/operative-openai/connection`, and the agent from `createAgent` with `maximumSteps: 1` and no tools, `retry` or `semanticEvents`. A call that cannot use the plan stops visibly and never falls back to a paid key: the connection holds only the plan token and reads no key or endpoint from the environment. Operative admits each call, and admits it again just before sending, so the Activity adds no admission of its own. The one observation producer is the Activity's, as in the plan example: it emits `started` from the `fetch` it gives Operative, which runs only after the last admission. Operative's own events identify an agent run, not a Temporal Run, so they stay off.

### Where it differs from the plan example

The Activity returns Operative's agent run ID, because Operative does not expose the provider's response ID. Do not use it to look a response up at the provider. Failures carry the same types and fixed text, and no Operative error is rethrown, because one can hold model text. Operative decides what a provider response means, so some of the [outcomes](#outcomes) differ. Below, a plan code is one of the error codes Operative knows for plan usage: `subscription_sharing_usage_limit_exceeded` (the quota code), `subscription_sharing_usage_unavailable`, `subscription_sharing_user_unavailable`, `subscription_sharing_user_not_eligible`, `subscription_sharing_unsupported_capability`, `subscription_sharing_route_not_supported`, `subscription_sharing_invalid_user`, `chatpass_v2_scope_not_authorized` and `chatpass_v2_invalid_authorization_context`. Any other code counts as none. The reason in `details` can differ where the type does not.

| Provider response | Plan example | Operative example |
| --- | --- | --- |
| HTTP 403 without a plan code | `ModelRequestFailed`, failed | `ModelReauthorizationRequired`, paused |
| HTTP 429 without a plan code | `ModelRequestFailed`, failed | `ModelQuotaExhausted`, paused |
| Any other error status without a plan code, except 401 and 500 or above, such as 400, 404 or 422 | `ModelRequestFailed`, failed | `ModelOutcomeUnknown`, failed, although the provider answered |
| HTTP error with a `chatpass_v2_` plan code | `ModelReauthorizationRequired`, paused, for HTTP 401, and otherwise `ModelRequestFailed`, failed | `ModelReauthorizationRequired`, paused |
| HTTP error with the quota code | `ModelQuotaExhausted`, paused, for HTTP 429, `ModelReauthorizationRequired`, paused, for HTTP 401, and otherwise `ModelRequestFailed`, failed | `ModelQuotaExhausted`, paused |
| HTTP 401 with any other plan code | `ModelReauthorizationRequired`, paused | `ModelRequestFailed`, failed |
| A streamed `error` event with a `chatpass_v2_` plan code | `ModelRequestFailed`, failed | `ModelReauthorizationRequired`, paused |
| A streamed `error` event without a plan code, or a `response.failed` with any code but the quota code and `subscription_sharing_usage_unavailable` | `ModelRequestFailed`, failed | `ModelOutcomeUnknown`, failed |
| The quota code in an incomplete response | `ModelQuotaExhausted`, paused | `ModelOutcomeUnknown`, failed |
| An incomplete response for an output limit or a content filter | `ModelRequestFailed`, failed, and the selection is spent | `ModelRequestFailed`, failed, and the selection is not spent |
| An incomplete response for any other reason, or none | `ModelRequestFailed`, failed | `ModelOutcomeUnknown`, failed |
| The model declines to answer, or calls a tool with arguments that do not parse | Succeeds | `ModelRequestFailed`, failed, and the selection is not spent |
| A completed response with a tool call that has no `call_id`, or an output item Operative does not support, such as a `web_search_call` | Succeeds | `ModelOutcomeUnknown`, failed |

As in the plan example, `ModelOutcomeUnknown` commits no event. The plan example's 1,000,000 byte limit and `resp_` ID check do not apply.

If the host's state changes between Operative's two admissions, nothing is sent and no event is emitted. The Workflow gets the same type and reason as for a change before the first, so a permission suspended in that window pauses it. Unlike there, Operative records a failure, so the selection is spent, and other references made before then are refused. The 20-second request abort and cancellation behave as in the plan example: a call canceled in flight spends the selection.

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

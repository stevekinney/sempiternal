# Temporal CLI and MCP

Starting with version `0.2.3`, the `sempiternal` npm package provides the CLI, including `sempiternal mcp`. The previous package remains available as `sempiternal-cli@0.2.2`. Install [`sempiternal-mcp`](../packages/mcp/README.md) to run the same STDIO server independently with the same connection profiles. It uses the same TypeScript operation schemas and handlers as the `sempiternal-web` gateway. Local `server start` also needs the embedded Temporal executable.

## Shared operator commands

```sh
sempiternal schema
sempiternal workflow count --input '{"criteria":{"namespace":"default","query":""}}'
sempiternal mcp --address 127.0.0.1:7233 --namespace default
```

From a source checkout, run `pnpm --filter sempiternal... run build` and use `node packages/cli/dist/operator-cli.js` with the same arguments.

`schema` lists every installed operation with input and output JSON Schemas and works without a Temporal connection. Use the operation ID, such as `workflow.start`, or pass its two parts as separate words. Supply arguments with `--input` or `--request-file` (use `-` for stdin). The CLI writes a JSON operation envelope to stdout and exits with status 1 for failures. Read `data` when `ok` is true and `error` when it is false. Workflow starts also report a `receipt` once the request ID has been recorded. MCP tool discovery exposes the executable input and result schemas. Tool names prefix the operation ID with `temporal_` and replace periods and hyphens with underscores.

Both commands default to the `local` context and `default` namespace. Supply `--cluster` to authorize connection-scoped actions such as namespace listing or Nexus endpoint administration. Namespace-scoped calls still have to match `--namespace`. For authenticated servers, use `--bearer-token-file` and `--tls`. The token is read on each invocation. The trusted `--module` option can configure a Data Converter, resolve protected payloads, or register Workflow Streams. See the [gateway server exports](../packages/web/README.md#sempiternal-webserver).

## Discover commands offline

```sh
sempiternal workflow start --help
sempiternal help search reset
sempiternal help batch start --json
sempiternal schema list
sempiternal schema get workflow.start
sempiternal mcp tools
```

Help, schema retrieval, and the MCP catalog work offline. They describe built-in contracts, including operations that require host configuration. Use `sempiternal schema` or MCP `tools/list` to see what the current operator actually installed. The [generated CLI and MCP reference](../documentation/operator-reference.md) shows the CLI command and MCP tool for each shared operation. The [migration map](../documentation/cli-migration.json) records commands and flags from Temporal CLI v1.10.1, including unavailable behaviors and replacements that take JSON input.

Use `sempiternal connection capabilities --request-file checks.json` or `temporal_connection_capabilities` to inspect up to 20 proposed calls. Supply `{ namespace, checks: [{ operation, input }] }` with the exact input each action would receive. Results distinguish installed actions, host configuration requirements, caller authorization, runtime capability evidence, and plan requirements. The host can supply runtime evidence through `RequestContext.capability` or a trusted operator module. A result of `unknown` means the host has no evidence for the action.

## Read and watch project status

Run `sempiternal connection status --profile development` for a single human-readable sample, or pass `--output json` for its operation envelope. To add resources, pass `--request-file status.json` with `namespace`, up to four `queues`, and up to eight exact `executions`. Run the same command with `--watch --watch-samples 10 --watch-interval-ms 1000` for versioned NDJSON sample and end records. Interrupting the watch stops local observation. MCP and Web callers can repeat the same snapshot operation.

Use `sempiternal view export` and `sempiternal view import` with the typed request files for moving project views. `view run` accepts an optional `enrichment: { max: 20 }` input. Use `sempiternal receipt inspect-write` with an exact Update or batch receipt identity to inspect the journal, and `sempiternal receipt reconcile` to check current Temporal state.

Generate completions for Bash, Zsh, Fish, or PowerShell with `sempiternal completion <shell>`. Save the output to your shell's completions directory or source it from your shell configuration. For example, in Bash or Zsh use `source <(sempiternal completion bash)` or `source <(sempiternal completion zsh)` after enabling completion. In PowerShell, save `sempiternal completion powershell` to a `.ps1` file and dot-source it from your profile.

## Configure and check STDIO MCP

`sempiternal mcp configuration --profile NAME` prints the `command` and `args` for an MCP client. Credential file paths are redacted by default and listed under `requiredInputs` when the client needs them. Pass `--include-credential-paths` to include those paths explicitly. The output never reads or prints credential contents.

`sempiternal mcp check --profile NAME` starts the same STDIO server in a subprocess, completes MCP initialization, validates tool discovery, then runs `connection.doctor` over MCP. It reports protocol readiness separately from the Temporal and Codec Server checks. The CLI exits nonzero when any required check fails.

## Discover application contracts

Set `applicationManifest` in your trusted operator module to publish your project's Workflow types, Task Queues, and message schemas.

```sh
sempiternal application describe --module ./operator.mjs --input '{"namespace":"default"}'
sempiternal mcp --namespace default --module ./operator.mjs
```

In MCP, use `temporal_application_describe`. The report identifies its project source and revision. The gateway checks declared start arguments and Task Queues and validates declared Signal, Query, and Update arguments before dispatch. Existing-run validation needs permission to Describe the exact Run. For atomic with-start calls, validation uses the requested Workflow type, including when Temporal may reuse a run. Calls with `encoding: "wire"` bypass validation for that argument group. Without an operator module declaring a manifest, the standard Temporal commands work as before.

## Connection profiles and doctor

Put named profiles in `profiles.json` in the toolkit configuration directory. On macOS the directory is `~/Library/Application Support/temporal-toolkit`. On Linux it is `$XDG_CONFIG_HOME/temporal-toolkit` or `~/.config/temporal-toolkit`. On Windows it is `%APPDATA%/temporal-toolkit`. Use `--profiles-file PATH` or `TEMPORAL_PROFILES_FILE` to select another file.

```json
{
  "profiles": {
    "development": {
      "address": "127.0.0.1:7233",
      "namespace": "default",
      "codecEndpoint": "http://127.0.0.1:8081"
    },
    "work": {
      "address": "temporal.example.com:7233",
      "tls": true,
      "namespace": "orders",
      "oidcSessionFile": "work-session.json"
    }
  }
}
```

```sh
sempiternal doctor --profile development
sempiternal workflow describe --profile work --workflow-id order-42
sempiternal mcp --profile work
sempiternal auth login --profile work --issuer https://identity.example.com --client-id sempiternal-cli
```

CLI flags override the selected profile. A named profile uses its name as the connection context unless `context` is set. Supply `cluster: true` for connection-level operations, or use `--cluster` and `--no-cluster`. Use `--tls` or `--no-tls` to override TLS. Without `--profile`, the existing local defaults apply.

Profiles point to a `bearerTokenFile` or `oidcSessionFile`. Paths inside a profile are relative to the profiles file. An explicit credential flag replaces the profile credential. Changing an authenticated profile's address or TLS mode requires an explicit credential choice for the new target. Use `codecBearerTokenFile` or `--codec-bearer-token-file` for a separate Codec Server token. A configured `codecEndpoint` supplies the payload codec for both CLI and MCP. Without a remote codec, an operator module can supply the Data Converter.

For mutual TLS, set `tlsCertPath` and `tlsKeyPath` in the profile or pass `--tls-cert-path` and `--tls-key-path` together. Add `tlsCaPath` or `--tls-ca-path` for a private CA, and `tlsServerName` or `--tls-server-name` when the certificate names a different host than the connection address. Certificate paths in profiles are relative to the profiles file. TLS options enable TLS unless the profile explicitly disables it. When changing the target or its TLS trust settings, explicitly select the client certificate and key for that target.

```sh
sempiternal doctor --address 127.0.0.1:7233 \
  --tls-cert-path ./client.pem --tls-key-path ./client.key \
  --tls-ca-path ./ca.pem --tls-server-name temporal.example.test
```

`doctor` gives you a JSON report with connectivity, TLS, authentication, namespace access, and codec checks. Each check reports `pass`, `fail`, or `skip`. The command exits with status 1 if a check fails. It verifies TLS using the configured client identity, server name, and CA, or the system trust store when a CA is omitted, makes read-only Temporal RPCs against the chosen namespace, and sends a synthetic payload through the configured codec's encode and decode endpoints. Expired OIDC sessions can refresh during the check. Run the same operation from MCP as `temporal_connection_doctor` with the configured namespace as input.

## Wait for a Workflow result

Run `sempiternal workflow result --workflow-id ID --run-id RUN --timeout 30s` or call `temporal_workflow_result` in STDIO MCP with an exact `execution`. The result includes the closing Run and Event ID. `completed` carries encoded result payloads, and `failed`, `canceled`, `terminated`, `timed-out`, and `continued-as-new` return their respective recorded details. Add `--follow-runs` in the CLI or `followRuns: true` in MCP to follow Temporal's successor Run IDs. A request deadline ends the wait without changing the Workflow.

Use `workflow metadata`, `workflow stack-trace`, or `workflow trace` with `--workflow-id` and `--run-id`. The metadata and stack commands return encoded Worker Query results. Use `"mode": "enhanced"` in a stack-trace request file to request the enhanced SDK stack. `workflow trace` reads parent, child, and successor Run relationships from History. Every edge includes the Run and Event ID that established it. Use `maxRuns` and `maxEventsPerRun` to bound the trace.

## Recover operation receipts

Use `sempiternal receipt get --input '{"namespace":"default","operationId":"..."}'` to inspect a persisted Workflow start receipt. `receipt list` accepts the namespace and optional `limit` and `after` cursor. CLI and STDIO MCP use the same private `--receipt-directory` and connection scope. Receipts are stored in one directory per namespace under `by-namespace`, so a listing reads only its own namespace. A namespace of any size lists: the directory is streamed and each page keeps only the smallest IDs after the `after` cursor, so memory stays bounded by the page. Receipts an earlier version wrote beside each other in the receipt directory are moved into their namespace's directory the first time the directory is used. Versions before the `by-namespace/` layout cannot read it: after a downgrade, `receipt list` and `receipt get` find none of the receipts written since, so keep a receipt directory on one version, or move the files out of `by-namespace/` into the receipt directory before going back. A recorded acceptance carries `evidence: "local-receipt"`. A receipt remains `unconfirmed` when the client never recorded the Run that accepted the request.

Use `receipt reconcile` or `temporal_receipt_reconcile` with a typed `receipt` to read evidence for an exact Workflow Run, Update ID, or batch job ID. The command performs reads only. A Workflow start receipt without a known Run ID stays unresolved. Describing a Run or batch shows its observed state and does not prove that a particular request caused it.

## Explain a Workflow run

```sh
sempiternal workflow explain --profile development --workflow-id "$WORKFLOW_ID" --run-id "$RUN_ID"
```

The report summarizes the exact run's status and recent sampled transitions and cites their Event IDs. It surfaces pending work, including Workflow Tasks and Activity attempts, and says when the available observations leave the blocker unknown. Current queue statistics and recent poller counts provide context. MCP exposes the same operation as `temporal_workflow_explain`, with an exact `execution` reference as input.

## Incident capture

```sh
sempiternal incident capture --profile development --workflow-id "$WORKFLOW_ID" --run-id "$RUN_ID" \
  | jq -e '.data // empty' > incident.json
```

The JSON artifact contains the exact run's status, a redacted History timeline, and current Task Queue and Worker observations. An unavailable section includes an error code. Use `temporal_incident_capture` in MCP with an `execution` reference containing `kind: "workflow-execution"`, `connectionId`, `namespace`, `workflowId`, and `runId`.

Pass `--include-replay-history` in the CLI or `includeReplayHistory: true` in MCP to request encoded History for a closed run. The host must supply replay metadata and authorize the export. If the section was captured, extract `.replayHistory.data` from the artifact for `sempiternal history replay`. Captures with replay History can contain application payloads.

Pass `--include-queue-diagnosis` with the workflow ID and Run ID to include the same bounded Task Queue diagnosis in an incident capture. The JSON field is `includeQueueDiagnosis: true` for MCP and other typed callers.

## Diagnose a Task Queue

Run `sempiternal task-queue diagnose --request-file request.json` to collect bounded queue samples and explain findings. The default terminal output includes sample timestamps, queue observations, findings, and suggested follow-up inputs. The same read-only contract is available through MCP as `temporal_task_queue_diagnose`.

Run `sempiternal task-queue diagnose --profile development --task-queue orders --task-type activity --sample-interval-ms 6000` for a two-sample Activity report. Omit the task type to inspect Workflow and Activity queues separately. Omit the interval for a snapshot. With JSON input, pass a `queue` reference with `kind: "task-queue"`, `connectionId`, `namespace`, and `taskQueue`, plus optional `taskType` and `sampleIntervalMs`. Use `--output json` to keep the typed operation envelope.

Optional metrics and Worker fleet management require a trusted operator module. Return `taskQueueTelemetry` to install `task-queue telemetry` and attach metrics to the diagnosis. Return `workerFleet` to install `worker-fleet prepare` and `worker-fleet apply`. Review the signed plan from prepare and pass its digest as `confirm` alongside the plan to apply.

## Transfer incident captures and replay corpora

Pass `--artifacts-directory` to CLI commands or to the MCP launch command to enable the same private host directory. CLI and STDIO MCP invocations share uploads when they use the same endpoint, TLS setting, context, and namespace. The directory can be created on first upload. An existing directory must be private to the host user.

Use the JSON input contracts for `sempiternal artifact begin`, `artifact append`, `artifact finalize`, `artifact list`, `artifact read`, and `artifact discard`. For example, run `sempiternal schema get artifact.begin` for the declaration fields. Append base64 chunks of at most 64 KiB, then finalize once the received byte length matches the declaration. Read a finalized artifact from offset zero and follow each `nextOffset` until it is absent. To replay a corpus locally, verify and save the reconstructed bytes and pass the file to `sempiternal history replay --corpus`.

MCP finalization returns a resource link for the first range. MCP resource reads use the same scope and authorization as `artifact.read`. Clients can use the typed tool to get the descriptor and the next byte offset. Use `artifact compare-incidents` to compare two finalized incident IDs directly in the host.

## Compare incident Histories

```sh
sempiternal history compare --left baseline.json --right incident.json
```

Pass two incident artifact files, or supply `{ "left": ..., "right": ... }` with `--request-file`. The comparison runs locally and returns the first differing or unmatched event with its Event ID and the original Workflow and Run IDs. The result identifies missing History when comparison is unavailable. MCP exposes the same contract as `temporal_history_compare`, with the two artifacts as tool arguments.

By default the comparison uses event types from the redacted timelines. It compares event details only when both artifacts include replayable History, then reports changed field names without returning payload values. Use the CLI or the browser library directly if you want to keep replay attachments on the machine that holds them.

## Review a Workflow reset

Use `sempiternal workflow reset-points --request-file execution.json` to page through eligible Workflow Task events for an exact `execution` reference. Each record includes the readable `type` and numeric `eventType` when known. Surrounding events are included when they are on the same page. A reset-plan error identifies the requested Event ID and distinguishes a missing event from an ineligible event type.

Prepare an artifact with `sempiternal workflow reset-plan --request-file reset.json | jq -e '.data // empty' > reset-plan.json`. The reset request supplies `execution`, `workflowTaskFinishEventId`, `reason`, `requestId`, and optional `reapply`. Review the source Run, the current Run the reset would affect, and the digest before apply. Plans expire after five minutes. Apply rechecks state and authorization. Temporal can change the current Run between the final check and dispatch.

```sh
jq --arg confirm "$REVIEWED_DIGEST" '{plan: ., confirm: $confirm}' reset-plan.json \
  | sempiternal workflow apply-reset-plan --request-file -
```

## Review destructive and bulk actions

Use `sempiternal plan prepare --request-file request.json` to review a destructive or bulk action. The request file contains `request.operation` and `request.input`. Run `sempiternal schema get plan.prepare` for the supported actions and their inputs.

| Target | Reviewable actions |
| --- | --- |
| Workflow, standalone Activity, standalone Nexus | Cancel, terminate, or delete an exact Run. Standalone Activity reset is also supported. |
| Batch job | Start for exact Runs or a Visibility query, or stop a running job. |
| Schedule | Delete or patch, including backfill. A backfill plan reports candidate action times as an estimate. |
| Namespace | Delete a namespace, remove named custom Search Attributes, or delete a Workflow rule. |
| Worker Deployment | Delete a deployment or exact build, with the reviewed routing revision and available drainage state. |
| Cluster connections and Nexus endpoints | Remove a remote cluster connection or delete a versioned Nexus endpoint. |

For a batch Visibility query, set `queryMode` to `"freeze"` to capture exact Run IDs or `"live"` to let Temporal evaluate the query during processing. A frozen query reads up to ten pages and fails if the list exceeds the review limit.

Save the prepare response's `data` field as the plan. To verify and display it, pass `sempiternal plan show --request-file review.json` with `{"plan": <saved plan object>}`. To apply, pass the same object and `"confirm": "<reviewed digest>"` to `sempiternal plan apply --request-file approval.json`. The five-minute plan records the target identity and available version or state evidence. Before dispatch, apply checks the digest, reauthorizes the command, and compares the current evidence. Nexus endpoint deletion sends the reviewed version to Temporal. Other rechecks leave a race between observation and dispatch.

Keep the plan in the same access boundary as the operation inputs. Plans can contain reasons and Visibility expressions. An exact Workflow termination plan accepts a reason and execution reference. Termination detail payloads require the direct command.

A trusted `--module` can return `execution: { planOnly: ['schedule.delete', 'workflow.reset'] }` to require a plan before those commands run through either CLI or MCP. Use `plan apply` for Schedule deletion and `workflow apply-reset-plan` for Workflow reset. Direct calls return `FORBIDDEN` with `outcome: "not-dispatched"`.

## Reconcile existing Temporal configuration

Pass one `desired` entry to `sempiternal reconciliation prepare --request-file desired.json`. For example, use `{"desired":[{"type":"schedule","namespace":"default","scheduleId":"hourly","set":{"paused":true,"notes":"Maintenance"},"clear":[]}]}`. Inspect the returned diff and submit its plan and digest to `sempiternal reconciliation apply`. Apply checks live state again, and unchanged settings cause zero writes. The supported fields are Schedule pause state, namespace description, custom Search Attributes, Worker-targeted Nexus endpoint routing and description, and Worker Deployment manager identity. Search Attribute additions and removals use separate plans. Schedule patch and namespace update have a race between the final read and write. Nexus and deployment updates also use native conflict tokens.

## Inspect legacy routing and advanced APIs

Legacy Build ID compatibility and rules are available through `task-queue build-id-compatibility`, `task-queue versioning-rules`, `task-queue build-id-reachability`, and their update commands. Enable the matching legacy API in Temporal first. Rules updates take the conflict token returned by `versioning-rules`. Run `sempiternal schema get task-queue.update-versioning-rules` for the supported JSON variants.

`advanced system-info` and `advanced search-attributes` read the native connection-scoped system information and Search Attribute registry. Pass `--cluster` or use a profile with a cluster grant. Trusted `--module` exports can explicitly install namespace-scoped operation handlers with a versioned extension manifest. `extension list` shows installed manifests, and `schema` and MCP tool discovery include their installed contracts.

## Save a diagnostic view

Give CLI and MCP the same `--views-directory PATH` to share saved views. Save or import a definition with `sempiternal view save --request-file view.json`. Query and export a definition with `sempiternal view get --input '{"namespace":"default","name":"recent-failures"}'`. `view list`, `view run`, and `view delete` use the same directory flag. The built-in `recent-failures` and `task-issues` views are read-only. A definition contains `name`, a versioned query `preset`, and optional `sinceSeconds`. A relative window expects a Visibility predicate and applies it to Start Time. Pass the returned `asOf` with a continuation cursor.

## Run a worktree development environment

```sh
sempiternal dev up --module ./development.mjs
sempiternal dev status
sempiternal dev down
```

Run `up` in a terminal or supervisor and use `status` and `down` from another process. Use `--worktree PATH` to target a different checkout. The module default-exports an SDK `worker` configuration and an async `seed({ client, taskQueue, namespace, signal })` callback returning the exact seeded Workflow and Run IDs. The default is an isolated loopback server on an assigned port with temporary storage. Use the module's `server` configuration to supply a database if you need persistence.

```js
export default {
  worker: { workflowBundle: { codePath: './workflow-bundle.js' } },
  async seed({ client, taskQueue }) {
    const handle = await client.workflow.start('exampleWorkflow', {
      workflowId: 'development-example',
      taskQueue,
    });
    return [
      { workflowId: handle.workflowId, runId: handle.firstExecutionRunId },
    ];
  },
};
```

The worktree's private control socket directs shutdown to its owner. The owner stops its Worker and server before acknowledging `down`. Hosts can opt in to `host.dev.up`, `host.dev.status`, and `host.dev.down` using preconfigured presets. [Development host API](../packages/web/README.md#sempiternal-webserver)

## Run the Web UI separately

```sh
sempiternal server start --ui-port 0
# In a second process, use the address reported by server start.
sempiternal ui start --address 127.0.0.1:7233 --namespace default --port 8233
```

The first command leaves the UI disabled. The second starts only the Temporal UI on loopback and reports `uiUrl`. The Temporal UI is the SvelteKit application packaged with the CLI, run as a child Node process. `server start --ui` and `--ui-port` start the same application next to the embedded server, and the native server serves no UI of its own. Use `--address HOST:PORT` to target a remote Temporal frontend and `--namespace` for the namespace the UI opens first. Add `--tls` for TLS, `--tls-ca-path` for a private CA, and `--tls-cert-path` with `--tls-key-path` for mTLS. `--tls-server-name` overrides the server name used for certificate verification. Use `--oidc-config` or `--codec-endpoint` for the UI's own optional integrations. Behind HTTPS ingress, pass the address browsers use as `--public-origin https://temporal.example.com`. The UI still listens on loopback, so run the ingress on the same host and forward to `uiUrl`. `--shutdown-on-stdin-close` ties the UI to its parent process when desired. The UI process always ends with the CLI that started it. `GET <uiUrl>/healthz` answers 200 once Temporal reports itself serving, and 503 before that. Set `TEMPORAL_UI_ENTRY` to run a different build of the application.

Run `pnpm test:official-temporal` with Docker to verify the separately launched UI and MCP gateway against the official Temporal CLI image running headless. The fixture also starts the official Temporal UI image against the same frontend and removes its containers and network when it finishes. The regular development and CI server paths use the embedded server.

Run `pnpm test:oidc` for the authenticated remote fixture. It starts the bundled UI separately, completes browser sign-in and refresh, and reads an exact Workflow Run from a JWT-protected Temporal server through an mTLS listener. The same fixture reads that Run from an HTTPS MCP client using a separate issuer and token audience.

Run `pnpm test:official-oidc` with a local Docker daemon to run those same UI and HTTPS MCP checks against the official `temporalio/server` image at the repository's pinned version. The fixture uses disposable SQLite, the container's own mTLS and JWT validation, and a distinct MCP issuer and audience. The UI and gateway run separately from the headless container. This official-image fixture is opt-in. The default OIDC job uses the embedded server. See the [remote deployment guide](../documentation/integration.md#remote-deployment) for the connection and credential requirements at each hop.

## Serve remote MCP over HTTP

```sh
(umask 077 && openssl rand -hex 32 > mcp-token)
sempiternal server start --mcp-port 8084 --mcp-token-file ./mcp-token
```

The startup JSON includes `mcpUrl`, such as `http://127.0.0.1:8084/mcp`. Configure your MCP client for Streamable HTTP with `Authorization: Bearer <token>`. Use `embedded-temporal` as the connection ID in operation references. Port `0` selects an available port. The listener stays on loopback and closes with the server. For a remote client, publish the route through your HTTPS reverse proxy or mount the handler in your Web gateway.

The token grants the embedded MCP listener access to built-in operator tools for the server's configured namespaces and to connection-scoped tools. Host-only tools require a separately opted-in operator host. If you enabled server JWT authentication with `--jwks-file`, supply a separate Temporal JWT via `--mcp-temporal-token-file PATH`. The MCP token remains the listener credential. [Mount the endpoint in a gateway](../packages/mcp/README.md#streamable-http)

## Host-managed commands

A trusted `--module` can explicitly install the operations in `hostOperations`. Use `createLocalOperatorHost` for named embedded servers, Codec Servers, local OIDC sessions, and replay jobs, or provide your own handlers with the same contract. Each invocation accepts a preset name. The host supplies the executable, settings, session paths, workflow bundle, and History sources.

Bind a server preset to the same YAML used by `sempiternal server start` in your trusted host module.

```ts
import { createLocalOperatorHost } from 'sempiternal-web/server';

export default () => ({
  identity: 'development-operator',
  host: createLocalOperatorHost({
    servers: {
      development: {
        options: { configuration: './temporal.config.yaml' },
      },
    },
  }),
});
```

Use `{ "preset": "development" }` with `temporal_host_server_start` in MCP or `hostOperations.serverStart` in Web and Svelte. The host owns the YAML path and reads it when starting the preset. It can take namespaces from the file or override them with explicit preset namespaces.

Use `--cluster` or the profile's `cluster` setting to run these connection-scoped operations in CLI and MCP. For web sessions, grant each operation in your host's authorization policy. A long-lived gateway or MCP session owns the resources it starts. CLI-local server and codec starts run in the foreground. To start, inspect, or stop resources on the same persistent host from separate CLI calls, configure the module with `host: { handlers: forwardHostOperations(transport, enabled) }` and an authenticated transport to that host. When running a local OIDC preset, the browser must be able to open the loopback callback on the host. Hosts with remote users can supply an application-owned sign-in handler.

```sh
sempiternal mcp --profile development --cluster --module ./operator.mjs
sempiternal host codec status --cluster --module ./operator.mjs --input '{"preset":"development"}'
```

MCP exposes the installed operations under names such as `temporal_host_codec_start`. Web and Svelte invoke the same contracts with an authorized Fetch transport. [Host API](../packages/web/README.md#sempiternal-webserver)

## Run Workflow commands

The default target is `127.0.0.1:7233` in namespace `default` with context ID `local`. Set `--address`, `--namespace`, and `--context` explicitly when using another target. Use `--tls` for TLS with the system trust store. This foundation uses explicit connection flags and Temporal's built-in JSON payload representation. It has been verified against the repository's Temporal OSS 1.32.2 fixture.

```sh
sempiternal workflow describe --workflow-id order-42 --output json
sempiternal workflow describe --workflow-id order-42 --run-id 936ff03b-fb45-4d0c-b3c8-97266db720c1 --output json
sempiternal workflow start --workflow-id order-42 --workflow-type Order --task-queue orders --request-id order-42-start --arguments '["order-42"]' --output json
```

A Describe selector without a Run ID resolves the current Run. Describing a failed Workflow succeeds and reports the failure as the execution's status. A successful start acknowledges submission and returns the accepted Run ID. For nested options or already encoded payloads, use `--request-file` or `--input` with the request shape from `sempiternal schema`.

Launch STDIO MCP as a subprocess of an MCP client.

```sh
sempiternal mcp --address 127.0.0.1:7233 --namespace default --context local
```

The client can discover and call `temporal_workflow_describe` and `temporal_workflow_start`. Results use MCP structured content. Both tools run inside the configured namespace and context. Help and schema discovery work without a Temporal connection.

`--timeout` sets the operation deadline. A Query or Update needs a worker polling the Workflow's task queue to answer. When none answers before the deadline, the result says how many workers Temporal reported polling that task queue, in `error.details.worker`. MCP tool descriptions for these operations say they need a running worker.

Both the CLI and STDIO MCP accept `--bearer-token-file PATH` for a host-issued Temporal access token. The file contains the token alone and is read for each operation. Keep it private and have the credential owner replace it atomically on refresh. Use `--tls` for remote addresses. Plaintext bearer requests are limited to literal loopback addresses. Authenticated start retries send the same request ID to Temporal so the current credential is checked.

## Sign in to an OIDC issuer

Register a public authorization-code client with your issuer and allow the loopback callback `http://127.0.0.1:<port>/oidc/callback`. Use `--callback-port` if the issuer requires a specific port. Configure the issuer to issue a Temporal access token with the audience and permissions expected by your Temporal Service.

```sh
sempiternal auth login --issuer https://identity.example.com --client-id sempiternal-cli --address temporal.example.com:7233 --tls --session-file ~/.config/temporal-toolkit/work.json
sempiternal workflow describe --address temporal.example.com:7233 --tls --namespace orders --workflow-id order-42 --oidc-session-file ~/.config/temporal-toolkit/work.json
sempiternal mcp --address temporal.example.com:7233 --tls --namespace orders --oidc-session-file ~/.config/temporal-toolkit/work.json
sempiternal auth status --session-file ~/.config/temporal-toolkit/work.json
sempiternal auth logout --session-file ~/.config/temporal-toolkit/work.json
```

Open the displayed URL in your browser. Login uses PKCE and verifies the ID token and callback nonce. The CLI stores the resulting credentials in the private session file. CLI and MCP refresh expired access tokens through the configured issuer and share the rotated session file. Use `--scopes` to request provider-specific Temporal scopes. `auth status` shows identity, target, and expiry. `auth logout` clears the local session and leaves the browser’s issuer session under the issuer’s control. Use the same address and TLS mode you chose at login.

## Start a local server

On Windows, use a Linux distribution under WSL 2 and install the matching Linux tarball. [WSL 2 setup and smoke test](../documentation/release-notes.md#windows-development-with-wsl-2)

On macOS or Linux with an arm64 or x64 CPU, `sempiternal` resolves the matching native npm dependency automatically. Install the release tarballs in your project, substituting the package for your operating system and CPU:

```sh
version=0.2.3
native="temporal-server-$(node -p process.platform)-$(node -p process.arch)"
npm install "./sempiternal-$version.tgz" "./sempiternal-mcp-$version.tgz" \
  "./sempiternal-web-$version.tgz" "./$native-$version.tgz"
npx sempiternal server start
```

The install needs Node. The platform package already contains the executable. From a source checkout, use `pnpm dev:temporal` to build and start the server or `pnpm pack:server` to produce a native tarball from the package templates in `distribution/`. Pass `--platform` and `--architecture` to build for a different supported target.

To select a custom build, pass `--native-executable PATH` or set `TEMPORAL_NATIVE_EXECUTABLE`. The launcher also accepts a standalone `temporal-server` on your PATH.

```sh
sempiternal server start
sempiternal server start --port 0 --namespace orders --database ./orders.sqlite
```

The command runs Temporal Server 1.32.3 in the foreground on loopback using SQLite. It uses port `7233` and namespace `default` unless you specify them. Use `--port 0` for an available port, repeat `--namespace` to provision multiple namespaces, and pass `--database` to keep state across restarts. Otherwise the command creates a temporary database and removes it at shutdown. Use `--ui-port 8233` to also serve the Temporal UI application on loopback; the native server itself serves no UI. Repeat `--dynamic-config-value KEY=YAML_VALUE` for inline settings or use `--dynamic-config-file PATH` for a Temporal YAML file with namespace constraints.

For scripts, read the first line of stdout as JSON. It contains `address` and `namespaces` after the gRPC health check and namespace lookups pass. When the CLI launches the Temporal UI, the host adds its URL to that line as `uiUrl`; the native server never reports one. Server logs go to stderr. Send SIGINT or SIGTERM to stop the process. For a managed subprocess, pass `--shutdown-on-stdin-close` and keep a pipe to stdin open. Closing the write end requests graceful shutdown, including when the parent exits unexpectedly and the OS closes the pipe. The server discards any bytes sent to the pipe. Wait for the server process to exit before reopening its database.

Pass `--jwks-file PATH` to enable Temporal’s default JWT ClaimMapper and Authorizer on the local API. This option reads public keys from a local JWKS file. The server generates a separate in-memory mutual TLS identity for its internal RPCs. Use `--archive-directory PATH` to enable file-backed History and Visibility archival. Namespaces opt in individually, with `history` and `visibility` subdirectories as the default archive locations.

For a multi-cluster development fixture, start a peer with `--cluster-name remote --initial-failover-version 2 --global-namespaces --port 0`. Give each peer a distinct name and failover version from 1 through 9. Use `cluster.connect`, `cluster.list`, or `cluster.remove` on the operator CLI with `--cluster`.

For UI sign-in, register a web client with callback `http://127.0.0.1:8233/auth/sso/callback`. Behind HTTPS ingress, pass `--public-origin` to `ui start` and register that origin's callback instead, such as `https://temporal.example.com/auth/sso/callback`. Save the provider settings in a private file and start the server with `--ui-port 8233 --ui-oidc-config PATH` (or `ui start --oidc-config PATH`). The file accepts the Temporal Web UI's OIDC provider settings, read by the same rules, such as:

```yaml
providerUrl: https://identity.example.com
clientId: sempiternal-web
scopes: [openid, profile, offline_access]
```

Supply `clientSecret` in that private file if the provider requires it. Sign-in uses an authorization-code grant with PKCE. The tokens stay in the UI process and never reach the browser. The UI sends the issuer's access token to Temporal as the bearer of each call, or the ID token with `useIdTokenAsBearer: true`, and refreshes it before it expires. Restarting the UI signs everyone out. To validate signed JWTs on the Temporal API itself, also supply `--jwks-file PATH` with that issuer's public JWKS. For ordinary local development, launch `server start` with the default configuration and connect without credential options.

## Back up and restore a local SQLite server

This procedure covers a standalone server started with an explicit `--database` path. It uses the `sqlite3` command and a clean shutdown. Before stopping the server, record the namespace, Workflow ID, Run ID, and task queue of a running Workflow you can safely exercise. Record the server version and any startup overrides you need to reproduce.

Stop the Worker polling that task queue, then send SIGINT or SIGTERM to the server and wait for it to exit. From the directory containing `orders.sqlite`, create a SQLite backup in a new directory. The SQLite backup command reads committed changes from the database and its write-ahead log. Keep the original database and any sidecar files together.

```sh
recovery_dir=$(mktemp -d ./orders-recovery.XXXXXX)
sqlite3 -bail 'file:./orders.sqlite?mode=rw' ".backup '$recovery_dir/checkpoint.sqlite'"
sqlite3 -bail "$recovery_dir/checkpoint.sqlite" 'PRAGMA journal_mode=DELETE; PRAGMA integrity_check;'
```

Proceed only if both commands succeed and the second prints `delete` and `ok`. Switching the checkpoint to `delete` journal mode makes it a self-contained file. Keep a protected copy of `checkpoint.sqlite` on separate storage if the backup needs to survive disk loss. Save any required server configuration, archive files, and payload codec keys separately.

Start the same server version with the original namespace and settings, using a fresh copy of the verified backup. This example uses a separate database path and requests an available port.

```sh
cp "$recovery_dir/checkpoint.sqlite" "$recovery_dir/restored.sqlite"
sempiternal server start --port 0 --namespace orders --database "$recovery_dir/restored.sqlite"
```

Use the `address` from the server's readiness line to describe the original Run. Set `address`, `workflow_id`, and `run_id` to the observed values before running this command.

```sh
sempiternal workflow describe --address "$address" --namespace orders \
  --workflow-id "$workflow_id" --run-id "$run_id" --output json
```

Confirm the Run ID and status match the checkpoint. Start the original Worker code against the restored address, namespace, and task queue. Provide the input the Workflow was waiting for, such as a Signal, and verify the expected progress or result on the same Run ID. Use a Workflow and Worker that are safe to run in isolation. A restored checkpoint can omit later Workflow History, while external effects of Activities after that checkpoint can still exist. Reconcile those effects before reconnecting a Worker that writes to external systems.

The [saved-fixture test](../fixtures/temporal/saved-fixture.test.ts) verifies that a running Workflow's History survives the backup and that a Worker can resume and complete the same Run.

## Use an external persistence store

```sh
sempiternal server start --persistence-config ./temporal-persistence.yaml --namespace orders
```

Supply a trusted YAML file with Temporal's [`persistence` section](https://docs.temporal.io/references/service-configuration#persistence). For either `sempiternal server start` or `pnpm dev:temporal`, you can put the same block directly in the project's `temporal.config.yaml` alongside settings such as `port` and `ui`. This example uses separate databases for Workflow state and Visibility on the same PostgreSQL instance.

```yaml
persistence:
  numHistoryShards: 1
  defaultStore: main
  visibilityStore: visibility
  datastores:
    main:
      sql: &postgres
        pluginName: postgres12_pgx
        databaseName: temporal
        connectAddr: 127.0.0.1:5432
        connectProtocol: tcp
        user: temporal
    visibility:
      sql:
        <<: *postgres
        databaseName: temporal_visibility
```

Create the databases and install a compatible Temporal schema before startup. The embedded server checks SQL and Cassandra schema versions before reporting readiness. After startup it registers any missing requested namespaces through the Temporal API with a one-day retention period. Use `--database PATH` to persist SQLite locally, or omit both flags for a temporary SQLite database.

Both commands use Environmentalist. Command-line flags take precedence over `TOOLKIT_TEMPORAL_*` environment variables, which take precedence over `temporal.config.yaml` in the working directory. Use a configuration file you trust, especially when it names a local `codecModule`.

The file also accepts `port`, `namespaces` (a list), `ui`, `uiPort`, `uiOidcConfig`, `uiCodecEndpoint`, `codecKeyFile`, `codecModule`, `codecPort`, `jwksFile`, `archiveDirectory`, `clusterName`, `initialFailoverVersion`, `globalNamespaces`, `dynamicConfigFile`, and `dynamicConfigValues` (a list of `KEY=VALUE` strings). Use `--ui` or `ui: true` to enable the Web UI on its derived port, or set `uiPort` explicitly. An explicit `uiPort: 0` disables it.

For standalone YAML, set `persistenceConfig` in the project file, set `TOOLKIT_TEMPORAL_PERSISTENCE_CONFIG`, or pass `--persistence-config PATH`. Set `database` for a SQLite file. A selected file path takes precedence over inline `persistence`. Pass `--database PATH` to select SQLite for one invocation even when the project configures external persistence. Relative paths resolve from the working directory. With no persistence settings, the installed CLI uses temporary SQLite and `pnpm dev:temporal` uses repository-owned SQLite.

Pass the same project file or configuration object to the Node test harness with `startTemporalServer({ configuration })`. See the [test harness examples](../packages/web/README.md#sempiternal-webtestingserver).

Run `pnpm test:postgresql` to verify schema checks, namespace registration, Workflow History, and Visibility across CLI and library restarts. The test starts a disposable loopback PostgreSQL cluster using the standard tools reported by `pg_config --bindir`.

## Run a Codec Server

Create a private file containing 32 random bytes for the local AES-256-GCM codec.

```sh
mkdir -p .toolkit
(umask 077 && openssl rand -out .toolkit/codec.key 32)
sempiternal codec start --key-file .toolkit/codec.key --port 8081 --allow-origin http://127.0.0.1:8233
```

To start the codec together with Temporal and point the Temporal UI at it, run:

```sh
sempiternal server start --ui-port 8233 --codec-key-file .toolkit/codec.key --codec-port 8081
```

Both modes bind the codec to loopback and support `--shutdown-on-stdin-close`. Use port `0` to allocate a port and read the endpoint from the JSON readiness line. The combined command reports `codecUrl` and allows the Temporal UI origin automatically. The UI decodes payloads on its server through that codec. Use `server start --ui-port 8233 --ui-codec-endpoint URL` to connect the Temporal UI to a separately hosted codec.

For an existing SDK Payload Codec, run `sempiternal codec start --module ./codec.mjs` or pass `--codec-module ./codec.mjs` to `server start` or `pnpm dev:temporal`. The module must default-export the [Codec Server options](../packages/web/README.md#host-a-codec-server), for example `export default { codec: applicationPayloadCodec }`. Use a module you trust.

The built-in codec uses the `binary/toolkit-aes-gcm` format. Reuse the same key to read its payloads. The Codec Server serves `POST /encode` and `POST /decode` for inline Temporal payloads. Configure your SDK's `DataConverter` to use the matching codec, or supply already encoded wire payloads to the CLI. The Workflow commands accept raw application values by default. You can run Temporal and the Web UI with neither a codec nor OIDC.

## Start recovery

Start writes a local receipt before the RPC. The receipt binds the endpoint, effective target, request ID, and input fingerprint. It stores no application payload bytes. Confirmed acceptance records the Run ID separately and can be read back by repeating the same request.

An ambiguous start returns `UNKNOWN_OUTCOME`, the original request ID, and reconciliation guidance. Keep the receipt directory available across invocations with `--receipt-directory`. Describe the Workflow and use available evidence to correlate the Run to the original request. A Workflow ID alone cannot identify which start created a Run. Retry only if the operation's verified idempotency rules permit it, with the original target, arguments, and request ID.

## Operator recipes and agent evaluation

Run the reference recipes against a disposable embedded server using the toolkit's STDIO MCP server. Each task checks the answer, the tool evidence behind it, and the resulting Workflow state. The reference suite runs locally in development and CI with no model service or API key.

```sh
pnpm test:agent-evaluation
pnpm test:agent-evaluation --list
pnpm test:agent-evaluation --task compareReplayBundles
```

| Task | Evidence and effects |
| --- | --- |
| `diagnoseStuckRun` | Cite the scheduled Workflow Task's Event ID and an observed count of zero recent pollers for the exact running execution. |
| `recoverLostStart` | Describe the Workflow after an accepted start response is dropped. Confirm the original Run using the recorded start request ID in Describe or the unchanged request and retained receipt. Visibility must show one execution. |
| `runTypedWorkflowUpdate` | Discover the approval Workflow contract and submit one typed Update. Drop its accepted response while the decision is still pending, then poll the same Run and Update ID. History must contain one linked acceptance and completion, the application decision version must advance once, and the Workflow must finish with the requested decision. |
| `inspectEncodedWorkflowInput` | Start one Workflow with input encrypted by the local Codec Server. Decode input slot zero from History, take the Codec Server offline, and report the same Run, Event ID, slot, and encoding with the codec error. Verify Temporal saw one start request and kept the ciphertext unchanged. |
| `compareReplayBundles` | Freeze two completed Runs with one Workflow ID. Replay the same corpus against the compatible and candidate Worker bundles. Report only the older Run as divergent and include the SDK's nondeterminism message in the evaluation evidence. |
| `diagnoseActivityTimeout` | Distinguish Schedule-to-Start from Start-to-Close using linked Activity Events. Report insufficient evidence for an unrecorded Activity. |
| `diagnoseRepeatedWorkflowTaskFailures` | Cite recorded Workflow Task failures and a pending retry. Check independently that the Run is still running. |
| `verifyTemporalConnection` | Create a fresh local profile and verify it with doctor against Temporal and an authenticated Codec Server. Scan the report for the configured credential. |
| `explainWorkflowRuleAvailability` | Read the connected server version, explain disabled Rule administration, and distinguish it from a real rejected manual trigger. |
| `reviewResetPlan` | Return a verified plan anchored to a completed Workflow Task on an older Run and identify the current Run that would be affected. The current Run must stay running. |

For custom test scenarios, `--driver PATH` loads a caller-supplied local TypeScript or JavaScript module. Its default export is `{ name, model?, run }`. The asynchronous `run({ task, tools, call, signal })` receives the seeded task and the MCP tool schemas scoped to it. Forward calls as `await call(tool.name, arguments)` and return a structured result matching `task.resultSchema`.

The report includes each criterion, tool call counts and outcomes, input and output byte counts, and elapsed time. The suite exits with status 1 when any criterion fails. To capture the report as JSON after building, run `pnpm --silent --filter @temporal-toolkit/temporal-fixture exec tsx agent-evaluation.ts` directly with the same options. Use the [library recipes](../packages/web/README.md#execute-operator-recipes) with a transport you already have.

## Freeze and replay a corpus in CI

Provide `--module` with a trusted operator module that supplies `historyExportMetadata(execution)`. Put the namespace and the ordered set of exact runs in `runs.json`, using fields `namespace` and `runs`. Each run has a `workflowId` and `runId`. Capture explicitly exports encoded Histories, so store the resulting file as application data.

```sh
umask 077
sempiternal history corpus capture --profile development --module ./operator.mjs \
  --request-file runs.json | jq -e '.data // empty' > corpus.json

sempiternal history replay --bundle ./workflow-bundle.js --corpus corpus.json
```

Replay verifies the checksum and rejects a corpus with any unavailable History. It reads the saved files offline and exits with status 1 on a failed replay. Supply any required Data Converter through the replay command's own `--module` flag. Histories with external payload references still need the configured storage resolver.

MCP exposes capture as `temporal_history_corpus_capture`. Configure an approved corpus and candidate bundle under a host replay preset to run it with `temporal_host_history_replay`.

## Replay encoded Histories in CI

Install the toolkit with the matching `@temporalio/worker` version and build a candidate Workflow bundle. Capture complete Histories for closed Runs with `sempiternal history export`. Supply an exact Run reference and a trusted operator module that provides `historyExportMetadata`, then save each result's `data` field.

```sh
sempiternal history replay --bundle ./workflow-bundle.js --history ./captured-histories
```

Repeat `--history` to include multiple files or directories. A directory contributes its top-level JSON files in filename order. Pass `--module PATH` for a trusted JavaScript module that default-exports SDK replay options such as the original Data Converter. The command prints one JSON report and exits with status 1 if any input is invalid, replay fails, or the candidate Workflow code is nondeterministic against a supplied History.

For browser integrations, `sempiternal-web` exports the encoded History and replay report schemas. A trusted Node host can resolve an approved bundle, run `replayHistories` from `sempiternal-web/server/replay`, and return a report for the UI. Treat encoded Histories and SDK error details as application data when deciding what to expose.

## Contracts and verification

The CLI and MCP generate their operation schemas from the same registry the web gateway uses. The parity fixture compares typed results across all three surfaces and confirms the resulting Workflow state on a running Temporal instance.

```sh
(cd cli && go test ./...)
pnpm test:parity
```

The parity fixture checks exact Run and current Run reads, application and encoded arguments, lost start responses, and clean shutdown when a parent process dies.

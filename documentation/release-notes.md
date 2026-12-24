# Sempiternal OSS operator tooling release notes

The CLI, STDIO MCP server, web gateway, Svelte resources, and TypeScript library share the same Temporal operations. The local development path uses the packaged Temporal Server and the TypeScript SDK. Ordinary local work and all ten evaluations run with no OIDC setup, model provider, or Temporal Cloud account.

Sempiternal `0.2.2` was the first stable release. The release workflow published its seven packages, with the CLI as `sempiternal-cli`, under the `latest` dist-tag with npm provenance.

- Discover commands offline through per-command help and shell completions. The generated reference lists CLI and MCP names, and the migration map records supported replacements and gaps. [Operator reference](operator-reference.md)
- Check capability evidence for proposed calls and watch selected queues and Runs with bounded NDJSON samples. [Status and capability commands](../cli/README.md#read-and-watch-project-status)
- Move saved views between project namespaces and enrich selected Visibility rows with exact-Run details. Inspect durable Update and batch receipts before reconciling with Temporal. [Release coverage](release-coverage.md#pre-ui-operator-contracts)
- Review reset, destructive, and bulk actions before applying them. `plan show` verifies a saved plan offline. `plan apply` requires the reviewed digest and rechecks current state. Temporal's native version checks protect writes where the RPC supports them. [Operator plans](../cli/README.md#review-destructive-and-bulk-actions)
- Move incident captures or replay corpora across a process boundary using bounded transfer and finalized artifact handles when the host enables it. The caller must explicitly include replayable History. [Artifact operations](../cli/README.md#transfer-incident-captures-and-replay-corpora)
- Connect to self-hosted Temporal Server `1.31.5` or newer within the tested feature matrix. The bundled development server runs `1.32.3`. [Compatibility](compatibility.md)
- Wait for exact Workflow results, inspect built-in Worker Queries and Run relationships, and reconcile receipts by their Temporal identities. A host can require a verified plan for specific destructive commands. [Operator guide](../cli/README.md)
- Review declarative changes to existing Temporal resources. Legacy routing is available when its server flags are enabled, and trusted modules can install namespace-scoped extension contracts. [Release coverage](release-coverage.md#pre-ui-operator-contracts)

## 0.2.3

Install the CLI with `npm install -g sempiternal@0.2.3`. The `sempiternal` command, bundled browser UI, and `sempiternal mcp` use the new npm package name. `sempiternal-mcp` and `sempiternal-web` are available separately. Existing installs can keep using `sempiternal-cli@0.2.2`.

## 0.2.4

`sempiternal-web@0.2.4` publishes the exact-action approval protocol, including the `sempiternal-web/approval/workflow` entry point. The `sempiternal`, `sempiternal-mcp`, and native server packages move to `0.2.4` with it.

## 0.2.5

The `sempiternal`, `sempiternal-mcp`, `sempiternal-web`, and native server packages move to `0.2.5` together.

- `createNativeSemanticProducer` can capture revision 2 model observations: what funded a call, where it says it ran, how each token count was measured, and any charge, quota, and evidence. Pass the revisions your receiver reads as `receiverVersions`, with `onDowngrade` and `onLoss`. A receiver that reads only revision 1 gets a revision 1 event, and `onDowngrade` names the fields it could not carry. Producers without these options still emit revision 1. `nativeSemanticModelDispatchIdentity` correlates each provider request with its Activity attempt. Events now follow the schema in `@lostgradient/backchannel`. [Capture model, tool, approval and artifact metadata](../packages/web/README.md#sempiternal-webserver)
- The opt-in `sempiternal-web/server/worker` entry hosts approved Activities on a Worker you manage and authorizes each provider call. It needs `@temporalio/worker`, which stays an optional peer dependency. Nothing else imports the entry. [Host customer-managed Activities](native-temporal-adapter.md#host-customer-managed-activities)
- `createCustomerOperationRouter`, exported from `sempiternal-web/server`, starts, waits for, and cancels registered operations on a customer's Task Queues. It needs no Worker runtime. [Route operations to customer Workers](native-temporal-adapter.md#route-operations-to-customer-workers)
- A command that Temporal accepted now reports `UNKNOWN_OUTCOME` when access is withdrawn or the deadline passes before the result returns. It no longer reports that the command was rejected or never sent. Reconcile it before sending it again.
- Artifacts can name the Workflow and Run they belong to, and `artifact.list` can filter by them.

## Verify a packaged install

From a source checkout, `pnpm test:installed-server` packs the CLI and the Linux server binary, then installs them and the pinned Temporal Worker SDK into a fresh Node container. `pnpm test:installed-server --host` runs the same walkthrough in an isolated install on the host with Go removed from the test `PATH`. The walkthrough starts a Server, runs a Workflow on a real Worker, watches the exact Run through the CLI, inspects and signals it through STDIO MCP, and verifies it completed. It also starts and seeds a separate Server through the public TypeScript harness and verifies shutdown. A CLI install without `@temporalio/worker` runs `sempiternal help` and serves the UI health check, and the native model Activity example runs from the installed archives without its provider key or response body reaching an observation or process output.

### Windows development with WSL 2

Open PowerShell as administrator and run `wsl --install -d Ubuntu` if you need a distribution. Restart Windows if prompted. Run `wsl --list --verbose` and confirm the distribution shows version `2`. Use Ubuntu's shell for Node, npm, and `sempiternal`. Keep the checkout and development data under your Linux home directory. [Install WSL](https://learn.microsoft.com/windows/wsl/install) · [Working across file systems](https://learn.microsoft.com/windows/wsl/filesystems)

Prepare the tarballs on a build host with Node, pnpm, and Go. Run `pnpm pack:local`, then run `pnpm pack:server --platform linux --architecture x64` for x64 or use `--architecture arm64` for arm64. In Ubuntu, `node -p process.arch` prints the architecture to match. Copy the `sempiternal-web`, `sempiternal-mcp`, `sempiternal`, and matching `temporal-server-linux-*` tarballs into an `artifacts/` directory in a checkout at the same revision. [Build and install the server packages](../cli/README.md#start-a-local-server)

Run the smoke test in Ubuntu using the repository's pinned Linux Node version and its npm. On a fresh Ubuntu 24.04 WSL distribution, install [`libatomic1`](https://packages.ubuntu.com/noble/libatomic1) before running the upstream Linux x64 Node binary.

```sh
sudo apt-get update
sudo apt-get install --yes --no-install-recommends libatomic1
```

The runner creates fresh install directories and uses the prebuilt packages.

```sh
uname -r
node --version
node tooling/test-installed-temporal-server.ts --host --artifacts-directory ./artifacts
```

Look for `ok 1 - packed CLI, SDK Worker, and MCP complete an exact Workflow Run`. The suite also verifies server seeding and shutdown through the library and a separate STDIO MCP install. Save the `wsl --list --verbose` and kernel output with the test result. The smoke test uses Node and npm inside WSL. Go and pnpm belong on the build host.

In GitHub Actions, open **WSL 2 smoke test** and select **Run workflow** once the workflow is on the default branch. The Ubuntu build job uploads the Linux x64 tarballs. The `windows-2025` job downloads them, installs Ubuntu 24.04 under WSL, and checks the WSL 2 kernel before running the packaged install. The workflow runs only on manual dispatch. [Workflow definition](../.github/workflows/wsl-smoke.yml) · [GitHub’s Windows runner image](https://github.com/actions/runner-images/blob/main/images/windows/Windows2025-Readme.md)

For day-to-day use, install the four tarballs into your Linux project and run `npx sempiternal server start --ui-port 8233` from Ubuntu. Open `http://localhost:8233` in a Windows browser. [Install command](../cli/README.md#start-a-local-server) · [WSL localhost forwarding](https://learn.microsoft.com/windows/wsl/networking#accessing-linux-networking-apps-from-windows-localhost)

See the [coverage report](release-coverage.md) for verification commands and supported behavior.

## Manual npm release

Open **npm release** in GitHub Actions and select **Run workflow**. Leave `publish` off to build and inspect seven tarballs. The CLI needs `sempiternal-web` and `sempiternal-mcp`, so the release includes both along with the four Linux and macOS server packages. Each platform job installs the tarballs on the matching OS and architecture, starts the embedded server, and completes a real Workflow before handing off its artifact. Download the `npm-javascript` and four platform artifacts from the run. [Release workflow](../.github/workflows/npm-release.yml)

Verification checks each archive manifest and reports versions that already exist. It runs `npm publish --dry-run` for available versions. Registry writes require a separate dispatch from the default branch with `publish` enabled. That job checks the whole release set for version conflicts before publishing server packages first, followed by Web, MCP, and CLI.

After publishing, run `node tooling/packed-consumers.ts --registry-version <version>` from a checkout with dependencies installed. It installs that `sempiternal-web` from npm without the Worker runtime and checks revision 1 and revision 2 capture. It builds and packs nothing from the checkout.

Prereleases use the `next` dist-tag in both verification and publishing. Install a published candidate by exact version for a reproducible check, or use `sempiternal@next` for the current candidate.

The first Sempiternal-branded release, `0.2.2-rc.1`, was published manually. The CLI moves to the `sempiternal` package after `0.2.2`. Existing installs can keep using `sempiternal-cli@0.2.2`. The earlier `temporal-mcp` package also remains available at its existing versions.

### First release of the `sempiternal` CLI package

For the first release under the new name, run **npm release** on the default branch with `publish` and `bootstrap_cli` enabled. The workflow verifies all seven archives and publishes the six dependencies through trusted publishing. Wait until their exact release versions are installable from npm. Download the verified `sempiternal` tarball from that run’s `npm-javascript` artifact. An npm maintainer then publishes that archive with the same release tag, `latest` for stable versions or `next` for prereleases.

Configure the trusted publisher for `sempiternal` when its following release is ready. Keep `bootstrap_cli` off for subsequent releases so the workflow publishes all seven packages through OIDC.

### Activate trusted publishing

Prepare a fresh shared version and pass the release dry run before creating the npm trusted publishers. A new connection expires unless that package successfully publishes through the trusted workflow within 48 hours. A dry run does not validate the connection. [npm trusted publishing](https://docs.npmjs.com/trusted-publishers/#trusted-publisher-configuration-expiry)

Configure `sempiternal`, `sempiternal-mcp`, `sempiternal-web`, `temporal-server-darwin-arm64`, `temporal-server-darwin-x64`, `temporal-server-linux-arm64`, and `temporal-server-linux-x64` in npm. For each package, select GitHub Actions, set the owner to `stevekinney`, the repository to `sempiternal`, and the workflow filename to `npm-release.yml`. Leave the environment blank and enable **Allow npm publish** for direct release. npm may require a maintainer’s two-factor authentication when saving the connection.

Run **npm release** on the default branch with `publish` enabled. The publish job uses GitHub’s OIDC identity and needs no npm token. Verify the published versions and tags on the public registry, then confirm each package’s trusted publisher is validated in npm settings.

## Recovering a release

If publishing stops partway through, inspect the exact version and dist-tags of all seven packages. Once the cause is fixed, run **npm release** with `publish` enabled again. It skips a package whose published archive is identical to the new build, and refuses to publish anything if one differs. If it refuses, use a fresh shared version for the replacement run. Repeat the matching-platform installs and the real Workflow smoke test before moving the release tag.

For a bad prerelease, point `next` back to the last verified candidate for each package. Remove `next` from an affected package if it has no previous candidate. Users can pin the last verified CLI, MCP, or Web version by installing with `--save-exact`. Leave already-published versions available to pinned installs and deprecate affected versions with a message identifying the replacement. Use private vulnerability reporting for dependency incidents. [Security policy](../SECURITY.md)

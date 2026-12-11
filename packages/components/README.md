# @temporal-toolkit/components

Svelte 5 pages for operating Temporal OSS. The kit ships whole pages (executions, schedules, task queues, deployments and more), the small components those pages are built from, and the resource helpers that read from and send commands to a Temporal gateway. Your application keeps routing, scope, and the shell around the page; the kit renders what goes inside it.

## Requirements

A host application provides four things before it mounts a page:

- Svelte 5 and the peer dependencies listed below.
- A transport, installed with `setTemporalTransport` from `temporal-svelte`. Pages read and send commands through it. The `sempiternal-web/http` entry provides `createHttpTransport`, which is what the reference application uses.
- A host, installed with `setTemporalUiHost`. It supplies the scope the page runs in, a link builder for each page, navigation, and the URL's search parameters.
- Cinder loaded once, with `import '@lostgradient/cinder'`, plus whatever stylesheet your application uses for Cinder's tokens.

A page never takes its scope as a prop. It reads the connection and namespace from the host, so it cannot be pointed at a scope the host did not grant.

### Peer dependencies

- `svelte`: `~5.58.0`
- `@lostgradient/cinder`
- `temporal-svelte`
- `sempiternal-web`

The Cinder version will be pinned to a published release.

## Usage

Set the transport and the host once, in a layout that wraps every page. Both are stored as getters, so a scope change in your router flows into the pages without remounting them. The transport claims the gateway's authorization key in every envelope; in the reference application the server's layout load returns it as `authorizationKey`, the value of the session cookie the gateway checks.

```svelte
<!-- +layout.svelte -->
<script lang="ts">
  import '@lostgradient/cinder';
  import '@temporal-toolkit/components/page-layout.css';
  import { page } from '$app/state';
  import { goto } from '$app/navigation';
  import { setTemporalTransport } from 'temporal-svelte';
  import { createHttpTransport } from 'sempiternal-web/http';
  import {
    setTemporalUiHost,
    type TemporalUiHost,
  } from '@temporal-toolkit/components';

  let { children, data } = $props();

  const connectionId = $derived(page.params.connectionId ?? 'local');
  const transport = $derived(
    createHttpTransport({
      endpoint: `/temporal/${encodeURIComponent(connectionId)}`,
      context: { connectionId, authorizationKey: data.authorizationKey },
    }),
  );
  setTemporalTransport(() => transport);

  setTemporalUiHost((): TemporalUiHost => ({
    scope: { connectionId, namespace: page.params.namespace },
    links: {
      executions: ({ connectionId, namespace }) =>
        `/connections/${connectionId}/namespaces/${namespace}/executions`,
    },
    navigate: (href, options) =>
      void goto(href, { replace: options?.replace === true }),
    search: page.url.searchParams,
    setSearch(partial) {
      const next = new URL(page.url.href);
      for (const [name, value] of Object.entries(partial)) {
        if (value === undefined) next.searchParams.delete(name);
        else next.searchParams.set(name, value);
      }
      void goto(next, { replace: true });
    },
  }));
</script>

{@render children()}
```

Then mount a page from a route. The reference application's executions route is exactly this.

```svelte
<!-- routes/connections/[connectionId]/namespaces/[namespace]/executions/+page.svelte -->
<script lang="ts">
  import { executionsPage as Executions } from '@temporal-toolkit/components';
</script>

<svelte:head><title>Executions | Temporal</title></svelte:head>

<Executions />
```

A page links to another page only when the host's `links` has a builder for it and the builder returns a string. Pages with no builder render plain text instead, so a host may pass any subset.

## `@temporal-toolkit/components`

The root entry exports the host contract, every page, the shared components, the resource helpers, and a few copy and plan helpers.

### Host

- `setTemporalUiHost`: installs the host in Svelte context, as a getter so scope changes stay reactive. A consumer sets this context and the transport.
- `TemporalUiHost`: the type of everything a page needs from the application around it: `scope`, `links`, `navigate`, `search` and `setSearch`.
- `TemporalUiScope`: the connection, and for namespace pages the namespace, that the host grants a page.
- `TemporalUiSearch`: the read side of the URL's search parameters, which a host may back with a read-only object.
- `NavigateOptions`: the options `navigate` accepts, currently `replace`.
- `resolveLink`: returns the href for a page when the host supplied a builder that returned a string, and `undefined` otherwise, in which case the caller renders plain text.
- `getTemporalUiHost`: reads the host getter from context; the other half of the pair `setTemporalUiHost` belongs to, for components that live inside a host.

### Route identifiers and links

- `PageId`: the union of the ids of every page the kit defines.
- `pageIds`: the ids of every page the kit defines, in route order.
- `builtPageIds`: the ids of the pages built in this release.
- `PageLinks`: one optional href builder per page, which is the `links` field of the host.
- `PageLinkParameters`: the parameters each page's link builder receives, keyed by `PageId`.

### Pages

Each page is a Svelte component that takes no props. The export names are the camel-cased page id followed by `Page`, and each page is also importable on its own through `@temporal-toolkit/components/pages/<page-id>`.

- `connectionsPage`: the list of connections.
- `namespacesPage`: the namespaces of a connection.
- `nexusEndpointsPage`: the Nexus endpoints of a connection and one endpoint's detail.
- `clustersPage`: the clusters of a connection.
- `commandJournalPage`: the commands this tab has sent and their outcomes.
- `attentionPage`: what needs attention in a namespace.
- `projectStatusPage`: the status of a project in a namespace.
- `executionsPage`: the executions list of a namespace.
- `workflowChainPage`: the chain of runs for one workflow id.
- `runNowPage`: a run's current state.
- `runHistoryPage`: a run's event history.
- `runFailurePage`: a run's failure.
- `runMessagesPage`: a run's messages.
- `runPayloadsPage`: a run's payloads.
- `runActionsPage`: the actions available on a run.
- `standaloneActivityPage`: a standalone activity run.
- `standaloneNexusPage`: a standalone Nexus operation run.
- `schedulesPage`: the schedules of a namespace and one schedule's detail.
- `taskQueuesPage`: the task queues of a namespace.
- `taskQueuePage`: one task queue of a given task type.
- `workersPage`: the workers of a namespace and one worker's detail.
- `deploymentListPage`: the deployments of a namespace.
- `deploymentsPage`: one deployment version.
- `batchesPage`: a batch job.
- `namespaceSettingsPage`: a namespace's settings.
- `domainViewPage`: the view of one workflow type.

### Components

- `Address`: an identifier or address in monospace, selected in one click, with a copy control and breaks only at dots, colons, slashes and hyphens.
- `CapabilityReason`: explains why an action is not offered, from what `connection.capabilities` reported for that exact call, and draws nothing when the action is simply available.
- `FitTable`: read-only rows in Cinder's `fit` table, which wraps long values and stacks on a narrow container instead of scrolling sideways.
- `InlineConfirmFlow`: the two-press confirmation every consequential action shares, where the first press arms it and the second sends.
- `PlanReview`: the review step every plannable action shares: prepare, show, then apply with the digest as the confirmation.
- `ReviewOpener`: the button that opens a review, shown as the current item while that review is open.
- `StatusBadge`: the badge for a status word, in the tone `toneOf` gives it, never split across lines.
- `StatusText`: a sentence made of segments, where each status word renders as the inline badge and each identifier renders in monospace.
- `StatusTextSegment`: the type of one segment of `StatusText`: plain text, a status word, or an identifier.
- `WorkerPresence`: shows whether a worker polls a run's task queue, from the worker-presence shape an operation error carries.
- `ErrorMessage`: an error as a plain sentence with the raw code after it as a small monospace suffix.
- `Footnote`: a caption or footnote that sits the same step under whatever it follows.
- `ReadFailure`: a read that failed, rendering the capability reason for a refusal and a sentence with a way to read again for anything else.
- `StateGate`: the one place a collection chooses between its loading, empty and loaded states.
- `RunFrame`: the frame every run page shares, with the header, the tabs and the page under them.

### Resources and operations

- `createReadOperation`: a finite read of one gateway operation, scoped by connection, authorization key and namespace.
- `ReadOperationOptions`: the options `createReadOperation` takes.
- `createCommandOperation`: runs gateway commands, invalidates what each one staled, records them in this tab's command history, and reconciles an unknown outcome once.
- `CommandOperationOptions`: the options `createCommandOperation` takes.
- `createDirectDispatch`: reports whether the host also runs a call without a review, or only through a reviewed plan.
- `createCapabilityResource`: reads what `connection.capabilities` reports for the exact calls a page proposes, so a control that cannot work renders its reason.
- `CapabilityVerdict`: the entry, the kind and the observation time for one proposed operation.
- `ProposedCall`: an operation id and the input a page proposes to send.
- `createPlanResource`: the state machine behind a review, from prepare through show and apply, which never retries a command.
- `PlanStage`: the stages of that state machine, from `idle` to `applied`, `failed` or `unconfirmed`.
- `planErrors`: the fixed wording for a plan that changed or expired.
- `PlanDriver`: what `PlanReview` needs from a kind of plan so one state machine drives both.
- `operationPlanDriver`: the driver for a plannable command, using `plan.prepare`, `plan.show` and `plan.apply`.
- `resetPlanDriver`: the driver for a workflow reset, which has its own pair of contracts.
- `reconcileUnknownOutcome`: reads what Temporal shows with `receipt.reconcile`, once, for a command whose outcome is unknown, and never dispatches the original again.
- `Reconciliation`: the result of that reconcile, either reconciled with a result or failed with an error.
- `scopeKeyOf`: the key a resource is scoped by, built from the connection, the authorization key and the namespace.

### Copy and plan helpers

- `capabilityKind`: turns the contract's evidence for one operation into a single `CapabilityKind`.
- `CapabilityKind`: the union of reasons a capability can have, such as `available`, `plan-required` or `forbidden`.
- `capabilityKinds`: every `CapabilityKind` as an array.
- `capabilityCopy`: the label, title, body, tone and blocking flag for each `CapabilityKind`.
- `hostEnables`: what the person running the host does to enable an operation.
- `describeOperationPlan`: the facts a review shows about a `plan.prepare` plan, with the digest apart from the lines.
- `withTargetFacts`: adds facts a page knows about its target ahead of the plan's lifetime.
- `FactItem`: one labelled fact in a plan's review.
- `PlanFacts`: what a review shows about a plan, independent of which kind of plan it is.
- `toneOf`: the tone of a status word, neutral when the word has no entry.
- `Tone`: the union of tones a status can take.
- `reviewPanel`: reactive state that is open while a review panel is open beside the page, so the shell can leave it room.

## Page subpath entries

Each page is importable on its own as `@temporal-toolkit/components/pages/<page-id>`, where the id is one of `pageIds`, for example `@temporal-toolkit/components/pages/executions`. The default export is the page component and needs the same transport and host as the root entry. Importing a single page keeps the other pages out of your bundle.

```svelte
<script lang="ts">
  import Executions from '@temporal-toolkit/components/pages/executions';
</script>

<Executions />
```

## Page layout stylesheet

`@temporal-toolkit/components/page-layout.css` holds the vertical rhythm of a page's column, written once. A `page-layout` container stacks its children, and a section sits one Cinder section step under whatever is above it. The pages import it themselves; import it in your shell too so the shell's own columns share the rhythm. The package marks CSS files as side effects, so a bare import is kept.

## Route manifest

`@temporal-toolkit/components/route-manifest.json` is the machine-readable list of routes. Each entry has an `id`, a `level` (`connection`, `namespace` or `design`), a `label`, a URL `pattern` with `:parameter` segments, its `parameters`, whether it is `shipped` and whether it is a `kitPage`. Use it to generate your route table or to check that your routes cover every kit page.

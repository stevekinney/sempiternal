<script lang="ts">
  // The frame every run page shares: the header (breadcrumbs, title, the run's one status), the
  // tabs, and the page under them. It is a layout, so it stays mounted while a person moves among
  // the tabs; it reads the run once and gives the page the result through context, so the header,
  // the tabs and the page can never disagree about whether the run is open, has no worker, or has
  // closed. Whether the run is open or closed is derived in one place (`deriveRunState`).
  import type { Snippet } from 'svelte';
  import {
    Breadcrumbs,
    CopyButton,
    PageHeader,
    Segment,
    SegmentedControl,
    Skeleton,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { shortRun } from '../../lib/run/identifiers.js';
  import {
    deriveRunState,
    failureOffered,
    offeredTabs,
    statusWordOf,
    type RunTab,
  } from '../../lib/run/run-state.js';
  import StatusBadge from '../status-badge.svelte';
  import { createRunReading, setRunContext } from './run-reading.svelte.js';

  let {
    workflowId,
    runId,
    tab,
    children,
  }: {
    workflowId: string;
    runId: string;
    /** Which tab the page under the frame is. The host knows it from its route. */
    tab: RunTab;
    children: Snippet;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const reading = createRunReading({
    transport,
    scope: () => host().scope,
    workflowId: () => workflowId,
    runId: () => runId,
  });
  $effect(() => reading.activate());

  const data = $derived(reading.result?.data);
  const state = $derived(
    data === undefined
      ? undefined
      : deriveRunState(data.description, data.explain),
  );
  setRunContext(() => ({
    workflowId,
    runId,
    reading,
    get state() {
      return state;
    },
  }));

  const connectionId = $derived(host().scope.connectionId);
  const namespace = $derived(host().scope.namespace);
  const target = $derived({
    connectionId,
    namespace: namespace ?? '',
    workflowId,
    runId,
  });
  const tabIds = {
    now: 'run-now',
    history: 'run-history',
    failure: 'run-failure',
    messages: 'run-messages',
    payloads: 'run-payloads',
    actions: 'run-actions',
  } as const;
  const hrefOf = (id: RunTab) =>
    namespace === undefined
      ? undefined
      : resolveLink(host().links, tabIds[id], target);

  // The Failure tab is offered once the run is known to have closed with a failure. Until the
  // description answers, the strip holds the five tabs every run has.
  const tabs = $derived(offeredTabs(state));

  // An address for the Failure tab of a run that did not close with a failure opens Now instead.
  $effect(() => {
    if (tab !== 'failure' || state === undefined || failureOffered(state))
      return;
    const now = hrefOf('now');
    if (now !== undefined) host().navigate(now, { replace: true });
  });

  const executionsHref = $derived(
    namespace === undefined
      ? undefined
      : resolveLink(host().links, 'executions', { connectionId, namespace }),
  );
  const attentionHref = $derived(
    namespace === undefined
      ? undefined
      : resolveLink(host().links, 'attention', { connectionId, namespace }),
  );
  const chainHref = $derived(
    namespace === undefined
      ? undefined
      : resolveLink(host().links, 'workflow-chain', {
          connectionId,
          namespace,
          workflowId,
        }),
  );
  const crumbs = $derived([
    ...(namespace === undefined
      ? []
      : [
          {
            label: `Namespace ${namespace}`,
            ...(attentionHref ? { href: attentionHref } : {}),
          },
        ]),
    {
      label: 'Executions',
      ...(executionsHref ? { href: executionsHref } : {}),
    },
    {
      label: `Workflow ${workflowId}`,
      ...(chainHref ? { href: chainHref } : {}),
    },
    { label: `Run ${shortRun(runId)}` },
  ]);
  // The title is the workflow type, under a muted line that says it is one, or, until the run is
  // read, the same line over a placeholder at the title's size: never the workflow id, which is
  // already in the breadcrumbs. A run that cannot be read has no type to show, so the title says
  // what the page is. The accessible name carries the kind, as the line above the type does.
  const heading = $derived(data?.description.workflowType);
  const titleText = $derived(
    heading === undefined
      ? reading.initialError === undefined
        ? 'Workflow type, loading run'
        : 'Run'
      : `Workflow type ${heading}`,
  );
</script>

<div class="frame" data-run-frame data-run-state={state?.phase}>
  <div class="header" data-run-header>
    <PageHeader
      headingLevel={1}
      class="run-title"
      {titleText}
      statusPlacement="inline"
    >
      {#snippet title()}
        {#if heading !== undefined}
          <span class="visually-hidden">Workflow type </span><code
            class="identifier"
          >
            {heading}
          </code>
        {:else if reading.initialError === undefined}
          <span class="visually-hidden">Workflow type </span>
          <span class="title-placeholder">
            <span class="visually-hidden">Loading run</span>
            <span aria-hidden="true">
              <Skeleton height="1em" width="12ch" />
            </span>
          </span>
        {:else}
          Run
        {/if}
      {/snippet}
      {#snippet status()}
        {#if state === undefined && reading.initialError !== undefined}
          <!-- The run could not be read, so there is no status to wait for and none is invented. -->
        {:else if state === undefined}
          <span class="status-placeholder" aria-hidden="true">
            <Skeleton height="18px" width="4.5rem" />
          </span>
        {:else}
          <StatusBadge word={statusWordOf(state)} />
        {/if}
      {/snippet}
      {#snippet actions()}
        <!-- The trail and the title say the run's name once; these copy the full identifiers it
             shortens, and name their kind without saying the value again. -->
        <span class="copy-actions">
          <CopyButton
            value={workflowId}
            label="Copy the workflow ID"
            copiedLabel="Workflow ID copied"
          >
            Copy workflow ID
          </CopyButton>
          <CopyButton
            value={runId}
            label="Copy the run ID"
            copiedLabel="Run ID copied"
          >
            Copy run ID
          </CopyButton>
        </span>
      {/snippet}
      {#snippet breadcrumbs()}
        <Breadcrumbs class="run-crumbs" items={crumbs} />
        <!-- The kind of the identifier sits above the title, outside it: Cinder places the inline
             status level with the title's first line, so the status lands level with the type and
             no Cinder class is restyled. The heading says the kind in words for a screen reader,
             and this line is hidden from one so it is heard once. -->
        {#if heading !== undefined || reading.initialError === undefined}
          <span class="kind" aria-hidden="true">Workflow type</span>
        {/if}
      {/snippet}
    </PageHeader>
  </div>

  <SegmentedControl
    id="run-tabs"
    label="Run sections"
    labelVisible={false}
    variant="navigation"
    density="toolbar"
  >
    {#each tabs as item (item.tab)}
      {@const href = hrefOf(item.tab)}
      <!-- A tab the host has no address for cannot open, so it is left out. -->
      {#if href !== undefined}
        <Segment {href} current={item.tab === tab}>{item.label}</Segment>
      {/if}
    {/each}
  </SegmentedControl>

  {@render children()}
</div>

<style>
  .frame {
    display: grid;
    gap: var(--cinder-space-6);
    min-inline-size: 0;
  }
  /* Cinder gives the tabs a -3px block margin, so the steps above and below them were 21px and not
     the block step the rest of the app uses (24px). The tabs sit on the step like any block. A page
     style, not an application override: the budget is full. */
  .frame > :global(.cinder-segmented-control-container) {
    margin-block: 0;
  }
  /* The trail is painted over the title so its touch area lands on it; the buttons sit under the
     trail in a run that could not be read (no kind line between), so they are painted over it in
     turn and keep their own touch area. */
  .copy-actions {
    position: relative;
    z-index: 2;
    display: inline-flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
  }
  /* The kind of the identifier under it, as the namespace, chain, activity and Nexus pages draw it. */
  .kind {
    display: block;
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
    font-weight: var(--cinder-font-normal);
    line-height: var(--cinder-leading-snug);
  }
  /* The placeholder holds the title's line, so the header does not move when the type arrives. */
  .title-placeholder {
    display: inline-block;
    line-height: inherit;
    vertical-align: middle;
  }
  .visually-hidden {
    position: absolute;
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  /* The workflow type and the workflow id are identifiers, so they are monospace. */
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: inherit;
    overflow-wrap: anywhere;
  }
  :global(.run-crumbs li:nth-child(1) a),
  :global(.run-crumbs li:nth-child(3) a),
  :global(.run-crumbs .cinder-breadcrumbs__current),
  :global(.run-crumbs .cinder-breadcrumbs__back-label) {
    font-family: var(--cinder-font-mono);
    font-size: 0.94em;
  }
  /* A breadcrumb's touch area reaches past its line toward the title under it, so the trail is
     painted over the title and the finger lands on the link. */
  :global(.run-crumbs) {
    position: relative;
    z-index: 1;
  }
  /* On a phone the trail is a back link and the run's label. They sit on lines of their own, so the
     two never read as one run-on string. */
  :global(.run-crumbs[data-cinder-collapsed]) {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 0;
    margin-block-end: var(--cinder-space-2);
  }
  /* The run's label is the trail's last step, not a second title: at heading weight it competed
     with the title under it, so on a phone it reads in the body weight and the muted colour. */
  :global(.run-crumbs[data-cinder-collapsed] .cinder-breadcrumbs__current) {
    font-weight: 400;
    color: var(--cinder-text-muted);
  }
  /* Cinder decides the phone's collapsed trail in script, so the server's trail is the whole
     one on a single line, and the title moved down 26px when the app hydrated. Until it runs, below
     the collapsing width, the trail is drawn as the collapsed one is: the parent and the run's
     label on lines of their own. See documentation/temporal-ui/cinder-changes.md. */
  @media (max-width: 639px) {
    :global(
      html:not([data-temporal-ui-hydrated])
        .run-crumbs:not([data-cinder-collapsed])
        ol
    ) {
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 0;
    }
    :global(
      html:not([data-temporal-ui-hydrated])
        .run-crumbs:not([data-cinder-collapsed])
        li:nth-child(-n + 2)
    ),
    :global(
      html:not([data-temporal-ui-hydrated])
        .run-crumbs:not([data-cinder-collapsed])
        .cinder-breadcrumbs__separator
    ) {
      display: none;
    }
    :global(
      html:not([data-temporal-ui-hydrated])
        .run-crumbs:not([data-cinder-collapsed])
        li:nth-child(3)
    ) {
      display: flex;
      align-items: baseline;
      gap: 6px;
      padding-inline-start: 8px;
    }
    :global(
      html:not([data-temporal-ui-hydrated])
        .run-crumbs:not([data-cinder-collapsed])
        li:nth-child(3)::before
    ) {
      content: '\2039';
    }
    :global(
      html:not([data-temporal-ui-hydrated])
        .run-crumbs:not([data-cinder-collapsed])
        li:nth-child(3)
        a
    ) {
      max-inline-size: none;
      overflow: visible;
      text-overflow: clip;
      white-space: nowrap;
    }
    :global(
      html:not([data-temporal-ui-hydrated])
        .run-crumbs:not([data-cinder-collapsed])
    ) {
      margin-block-end: calc(var(--cinder-space-2) - 3px);
    }
    :global(
      html:not([data-temporal-ui-hydrated])
        .run-crumbs:not([data-cinder-collapsed])
        .cinder-breadcrumbs__current
    ) {
      font-weight: 400;
      color: var(--cinder-text-muted);
    }
  }
  /* Six short tabs fit one row on a phone once their side padding is a little tighter. */
  @media (max-width: 479px) {
    :global(#run-tabs .cinder-segmented-control-option) {
      padding-inline: 8px;
    }
  }
</style>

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
  // A long type wraps where its words meet (a capital after a lower-case letter or digit, or after
  // `.`, `_`, `-`, `/` or `:`), never mid-word with a letter left alone on the next line.
  const headingParts = $derived(
    heading?.split(/(?<=[a-z0-9])(?=[A-Z])|(?<=[._\-/:])/) ?? [],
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
            {#each headingParts as part, index}{#if index > 0}<wbr
                />{/if}{part}{/each}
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
        <!-- The separator is the frame's own element, so the phone form can leave out the one
             between the back link and the run's label, which sit on lines of their own. -->
        <Breadcrumbs class="run-crumbs" items={crumbs}>
          {#snippet separator()}<span class="crumb-separator">/</span>{/snippet}
        </Breadcrumbs>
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
    spacing="compact"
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
  /* Preserve the short Executions and Run labels. Only the long identifier crumbs give up width. */
  :global(
    .run-crumbs
      .cinder-breadcrumbs__list
      > li:is(:nth-last-child(3), :last-child)
  ) {
    flex-shrink: 0;
  }
  /* A breadcrumb's touch area reaches past its line toward the title under it, so the trail is
     painted over the title and the finger lands on the link. */
  :global(.run-crumbs) {
    position: relative;
    z-index: 1;
  }
  /* On a phone Cinder draws the trail as a back link and the run's label (its own CSS picks the form
     from the first paint, so the title never moves when the app runs). They sit on lines of their
     own here, so the two never read as one run-on string, and the run's label is the trail's last
     step, not a second title: at heading weight it competed with the title under it, so it reads in
     the body weight and the muted colour. COR-2795 covers a stacked form in Cinder. Stacked, the
     separator between the two would stand alone on a line, so it is left out. A long workflow id
     wraps inside the back link rather than widening the page. */
  @media (max-width: 639px) {
    :global(.run-crumbs[data-cinder-phone-below]) {
      flex-direction: column;
      align-items: flex-start;
      gap: 0;
      margin-block-end: var(--cinder-space-2);
    }
    :global(.run-crumbs[data-cinder-phone-below] .cinder-breadcrumbs__current) {
      font-weight: 400;
      color: var(--cinder-text-muted);
    }
    :global(.run-crumbs .cinder-breadcrumbs__back-label) {
      white-space: normal;
      overflow-wrap: anywhere;
    }
    .crumb-separator {
      display: none;
    }
  }
  /* A phone has no room for five or six sections in one row once touch targets and wider fonts are
     counted, and a strip that scrolls hides the last ones. So on a phone the tabs span the strip as
     Cinder's `fullWidth` does and wrap three to a row; the last row's tabs share its width, so five
     sections read 3 + 2 with no empty cell and six read 3 + 3. From 480px they keep one row. */
  @media (max-width: 479px) {
    .frame :global(.cinder-segmented-control-container:has(> #run-tabs)) {
      display: flex;
      inline-size: calc(100% + 2 * var(--_cinder-segmented-control-ring-room));
    }
    .frame :global(#run-tabs.cinder-segmented-control) {
      flex-wrap: wrap;
      inline-size: 100%;
      align-self: stretch;
    }
    .frame :global(#run-tabs .cinder-segmented-control-option) {
      flex: 1 1 30%;
    }
  }
</style>

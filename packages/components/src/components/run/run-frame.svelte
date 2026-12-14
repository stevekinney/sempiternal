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
    Dropdown,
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

  // The tabs a host has an address for. A tab with none cannot open, so it is left out.
  const linked = $derived(
    tabs.flatMap((item) => {
      const href = hrefOf(item.tab);
      return href === undefined ? [] : [{ ...item, href }];
    }),
  );
  // On a phone the strip keeps a run's first three sections: Now, History and, for a failed run, the
  // failure, or Messages for any other. The rest stand in a More menu beside the strip, whose button
  // takes the name of the section that is open when it is one of those.
  const primary = $derived(linked.slice(0, 3));
  const secondary = $derived(linked.slice(3));
  const openSecondary = $derived(secondary.find((item) => item.tab === tab));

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

  // A title that wraps keeps a box as wide as the room it was given, not as wide as its longest
  // line, so the status beside it stood at the room's far edge, up to 200px from the words. The
  // frame measures the type's lines and gives the title the width of the longest, so the status
  // sits just after it. It measures again when the header's room changes, when the type arrives,
  // and when the fonts finish loading, since each moves where the lines break.
  function fitTitleToItsLines(header: HTMLElement): () => void {
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      header.style.removeProperty('--run-title-fit');
      const code = header.querySelector('.run-title code');
      if (code === null) return;
      const range = document.createRange();
      range.selectNodeContents(code);
      const lines = [...range.getClientRects()].filter(
        (rectangle) => rectangle.width > 0,
      );
      if (lines.length === 0) return;
      const left = Math.min(...lines.map((rectangle) => rectangle.left));
      const right = Math.max(...lines.map((rectangle) => rectangle.right));
      header.style.setProperty(
        '--run-title-fit',
        `${Math.ceil(right - left) + 1}px`,
      );
    };
    const observer = new ResizeObserver(measure);
    observer.observe(header);
    void document.fonts?.ready.then(measure);
    measure();
    return () => {
      disposed = true;
      observer.disconnect();
      header.style.removeProperty('--run-title-fit');
    };
  }
</script>

<div class="frame" data-run-frame data-run-state={state?.phase}>
  <div
    class="header"
    data-run-header
    {@attach (header) => {
      void headingParts;
      return fitTitleToItsLines(header);
    }}
  >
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

  <div class="tabs-wide">
    <SegmentedControl
      id="run-tabs"
      label="Run sections"
      labelVisible={false}
      variant="navigation"
      density="toolbar"
      spacing="compact"
    >
      {#each linked as item (item.tab)}
        <Segment href={item.href} current={item.tab === tab}>
          {item.label}
        </Segment>
      {/each}
    </SegmentedControl>
  </div>
  <div class="tabs-phone">
    <SegmentedControl
      id="run-tabs-phone"
      label="Run sections"
      labelVisible={false}
      variant="navigation"
      density="toolbar"
      spacing="compact"
    >
      {#each primary as item (item.tab)}
        <Segment href={item.href} current={item.tab === tab}>
          {item.label}
        </Segment>
      {/each}
    </SegmentedControl>
    {#if secondary.length > 0}
      <Dropdown id="run-tabs-more">
        <Dropdown.Trigger
          variant={openSecondary === undefined ? 'ghost' : 'secondary'}
          size="sm"
          aria-label={openSecondary === undefined
            ? 'More run sections'
            : `More run sections, ${openSecondary.label} open`}
        >
          {openSecondary?.label ?? 'More'}
        </Dropdown.Trigger>
        <Dropdown.Menu>
          {#each secondary as item (item.tab)}
            <Dropdown.Item
              itemRole="menuitemradio"
              checked={item.tab === tab}
              onclick={() => item.tab !== tab && host().navigate(item.href)}
            >
              {item.label}
            </Dropdown.Item>
          {/each}
        </Dropdown.Menu>
      </Dropdown>
    {/if}
  </div>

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
  /* The title is as wide as its longest line, which the frame measures, so the status beside it
     follows the words rather than the room's far edge. The workflow type is the page's name and an
     identifier, so it is shown whole on as many lines as it needs: Cinder ends a title at two lines
     with an ellipsis and keeps the rest in a tooltip, which a finger cannot open, and a cut type
     cannot be told from a neighbour that shares its start. */
  :global(.run-title .cinder-page-header__title) {
    max-inline-size: var(--run-title-fit, none);
    display: block;
    -webkit-line-clamp: none;
    line-clamp: none;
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
  /* On a phone the header is short, so the run's sections are near the top of the screen. Cinder
     draws the trail as a back link and the run's label; they share one line here, with the
     separator between them, and wrap only when a long workflow id needs it. The run's label is the
     trail's last step, not a second title, so it reads in the body weight and the muted colour. The
     "Workflow type" line steps aside (the heading still says it to a screen reader), and the status
     sits beside the title, not on a line of its own. */
  @media (max-width: 639px) {
    :global(.run-crumbs[data-cinder-phone-below]) {
      flex-wrap: wrap;
      align-items: baseline;
      column-gap: var(--cinder-space-2);
      margin-block-end: var(--cinder-space-1);
    }
    :global(.run-crumbs[data-cinder-phone-below] .cinder-breadcrumbs__current) {
      font-weight: 400;
      color: var(--cinder-text-muted);
    }
    :global(.run-crumbs .cinder-breadcrumbs__back-label) {
      white-space: normal;
      overflow-wrap: anywhere;
    }
    /* The back link sits on the trail's baseline by its words, not by its chevron: Cinder centres
       the chevron in the link, and a flex box whose first item is an icon takes the icon's bottom
       edge as its baseline, which set the link's words 4px above the run's label. The chevron is
       centred on the link's first line, where a long workflow id wraps, and takes no part in the
       baseline. */
    :global(.run-crumbs .cinder-breadcrumbs__back) {
      align-items: baseline;
    }
    :global(.run-crumbs .cinder-breadcrumbs__back-icon) {
      align-self: flex-start;
      margin-block-start: calc((1lh - 1.125rem) / 2);
    }
    .crumb-separator {
      color: var(--cinder-text-muted);
    }
    .kind {
      display: none;
    }
    :global(.run-title .cinder-page-header__title-line) {
      align-items: center;
      column-gap: var(--cinder-space-3);
    }
    :global(.run-title .cinder-page-header__status) {
      flex: 0 0 auto;
      inline-size: auto;
    }
  }
  /* A phone has no room for five or six sections in one row, and a strip that scrolls hides the
     last ones. So below 480px the strip keeps Now, History and Failure, and the rest stand in a More
     menu at the right end of the same row. From 480px every section is a tab in one row. */
  .tabs-phone {
    display: none;
    align-items: center;
    justify-content: space-between;
    gap: var(--cinder-space-2);
  }
  @media (max-width: 479px) {
    .tabs-wide {
      display: none;
    }
    .tabs-phone {
      display: flex;
    }
  }
</style>

<script lang="ts">
  // The header every run page shares, a captured run's and an uncaptured run's alike: the title, the
  // breadcrumbs, the one status badge and the same strip of tabs. A tab that cannot open is left
  // out, as the navigation rule says, so a run whose history was not captured has Now alone and draws no strip. Every captured run has the same strip on every page. It renders
  // no wrapper of its own, so the page's grid spaces it like the rest.
  import { Breadcrumbs, PageHeader, Segment, SegmentedControl } from '@lostgradient/cinder';
  import StatusBadge from './status-badge.svelte';

  type Tab = { id: string; label: string; /** Where the tab goes; a tab without one cannot open. */ href?: string };
  let {
    title,
    crumbs,
    statusWord,
    tabs,
    current,
  }: {
    title: string;
    crumbs: { label: string; href?: string }[];
    /** The run's one status word, when it has one. */
    statusWord?: string;
    tabs: Tab[];
    current: string;
  } = $props();
</script>

{#snippet statusLine()}<StatusBadge word={statusWord ?? ''} />{/snippet}

<PageHeader headingLevel={1} {title} class="run-title" status={statusWord ? statusLine : undefined}>
  {#snippet breadcrumbs()}
    <Breadcrumbs class="run-crumbs" items={crumbs} />
  {/snippet}
</PageHeader>

<!-- A run with only one tab to offer has nothing to switch between, so it draws no strip. -->
{#if tabs.length > 1}
<SegmentedControl id="run-tabs" label="Run sections" labelVisible={false} variant="navigation" density="toolbar">
  <!-- Each tab is a real link to the same run on another tab, so it can be opened in a new window and the address always names it. -->
  {#each tabs as item (item.id)}
    <Segment href={item.href} current={item.id === current} disabled={item.href === undefined}>{item.label}</Segment>
  {/each}
</SegmentedControl>
{/if}

<style>
  /* Six short tabs fit one row on a phone once their side padding is a little tighter. */
  @media (max-width: 479px) { :global(#run-tabs .cinder-segmented-control-option) { padding-inline: 8px; } }
  /* The workflow type, the workflow ID and the namespace are identifiers, so they are monospace. */
  :global(.run-title .cinder-page-header__title) { font-family: var(--cinder-font-mono); }
  :global(.run-crumbs li:nth-child(1) a), :global(.run-crumbs li:nth-child(3) a), :global(.run-crumbs li:nth-child(4)) { font-family: var(--cinder-font-mono); font-size: 0.94em; }
</style>

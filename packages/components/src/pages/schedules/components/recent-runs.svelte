<script lang="ts">
  // The runs a schedule started, newest first. Each row is a whole-row link to the run, a finger
  // tall, and its text starts where the heading above it starts: the row's own padding is taken
  // back by a negative margin, so the tint a hover or a focus draws reaches past the text and the
  // text never sits off the column's edge.
  import StatusBadge from '../../../components/status-badge.svelte';
  import { utcStamp, type ScheduleRun } from '../lib/schedule-facts.js';

  let {
    runs,
    hrefOf,
  }: {
    runs: readonly ScheduleRun[];
    /** The address of a run's page, or `undefined` when the host has none or Temporal named no run. */
    hrefOf: (run: ScheduleRun) => string | undefined;
  } = $props();
</script>

<ul class="runs" data-recent-runs>
  {#each runs as run (`${run.workflowId}-${run.runId}-${run.at}`)}
    {@const href = hrefOf(run)}
    <li>
      {#if href !== undefined}
        <a class="run" {href}>
          {@render row(run)}
        </a>
      {:else}
        <span class="run">{@render row(run)}</span>
      {/if}
    </li>
  {/each}
</ul>

{#snippet row(run: ScheduleRun)}
  <code class="id">{run.workflowId || 'Not reported'}</code>
  <span class="meta">
    {#if run.result !== undefined}<StatusBadge word={run.result} />{/if}
    {#if run.at !== undefined}<span class="time">{utcStamp(run.at)}</span>{/if}
  </span>
{/snippet}

<style>
  .runs {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
  }
  .run {
    display: grid;
    gap: var(--cinder-space-1);
    align-content: center;
    min-block-size: 44px;
    margin-inline: calc(-1 * var(--cinder-space-3));
    padding: var(--cinder-space-2) var(--cinder-space-3);
    border-radius: var(--cinder-radius-control, 0.5rem);
    color: inherit;
    text-decoration: none;
    min-inline-size: 0;
  }
  a.run:hover {
    background: var(--cinder-surface-hover);
  }
  a.run:focus-visible {
    outline: var(--cinder-ring-width) solid var(--cinder-ring-color);
    outline-offset: -2px;
  }
  .id {
    font-family: var(--cinder-font-mono);
    font-size: var(--cinder-text-sm);
    overflow-wrap: anywhere;
  }
  .meta {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
  }
</style>

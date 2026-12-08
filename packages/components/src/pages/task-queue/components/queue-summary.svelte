<script lang="ts">
  // The queue at a glance: one headline from what the server reported, then the backlog, the age of
  // the oldest task, the rates and the pollers. Anything the server did not report says so, in
  // words, and is never drawn as zero.
  import { Link, Spotlight, Text } from '@lostgradient/cinder';
  import {
    absent,
    statusTone,
    type StatisticsFacts,
  } from '../lib/queue-facts.js';

  let { facts }: { facts: StatisticsFacts } = $props();

  const figures = $derived([
    { name: 'Backlog', value: facts.backlog },
    { name: 'Oldest task', value: facts.oldest },
    { name: 'Added per second', value: facts.added },
    { name: 'Dispatched per second', value: facts.dispatched },
    ...(facts.pollers === undefined
      ? []
      : [{ name: 'Pollers', value: facts.pollers }]),
  ]);
</script>

<div class="stats" data-queue-statistics data-queue-status={facts.status}>
  <Spotlight
    value={facts.headline}
    status={statusTone[facts.status]}
    statusLabel={facts.status}
  >
    {#snippet caveat()}{#if facts.status === 'Stuck'}Open runs on this queue
        make no progress until a worker polls it{/if}{/snippet}
  </Spotlight>
  <dl class="figures">
    {#each figures as figure (figure.name)}
      <div>
        <dt>{figure.name}</dt>
        <dd class:muted={figure.value === absent}>{figure.value}</dd>
      </div>
    {/each}
  </dl>
  <div class="summary-footer">
    <Text variant="caption" as="p">Approximate, as the server reports it.</Text>
    <Link href="#queue-diagnosis" underline="always" touchTarget>
      Diagnose capacity
    </Link>
  </div>
</div>

<style>
  .stats {
    display: grid;
    gap: var(--cinder-space-3);
    container: queue-figures / inline-size;
  }
  /* Two figures a row until the column has room for every figure on one row (four need 623px), so a
     column in between never leaves the last figure alone on a row of its own. */
  .figures {
    margin: 0;
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--cinder-space-4);
  }
  .summary-footer {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--cinder-space-2) var(--cinder-space-4);
  }
  @container queue-figures (min-width: 623px) {
    .figures {
      grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr));
    }
  }
  .figures dt {
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
  }
  .figures dd {
    margin: 0;
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--cinder-text-muted);
  }
</style>

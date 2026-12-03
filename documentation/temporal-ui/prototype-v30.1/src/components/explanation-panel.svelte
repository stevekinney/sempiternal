<script lang="ts">
  // What `workflow.explain` returned for an open run: the pending work it could see and the events
  // it cites. Each state the contract can return has its own words, and nothing here claims more
  // than the observations show. A caveat is said once, by the Spotlight above (see run-now); this
  // panel states only what is pending, then the page's own chart through `between`, then the last
  // events it cites. The source of the observation is one caption at the end.
  import type { Snippet } from 'svelte';
  import { AttemptsIndicator, GroupedList, GroupedListItem, Link, Section, Text } from '@lostgradient/cinder';
  import { href } from '../links';
  import { pendingKindText, type Explanation } from '../sample-observations';
  import { runs, seconds } from '../sample';
  import { maximumAttempts } from '../run-analysis';

  let { explanation, runId, queue, at, between }: { explanation: Explanation; runId: string; queue: string; /** When the observation was made, in milliseconds into the run. */ at: number; between?: Snippet } = $props();
  const eventHref = (id: number) => href('run-history', { run: runId, event: String(id) });
  const history = $derived(explanation.history);
  // The last three events are enough to see what just happened; the rest is the History tab.
  const cited = $derived(explanation.events.slice(-3));
</script>

<Section title="What the server reports as pending" level={2}>
  {#if explanation.blocking.state === 'observed-pending-work'}
    <GroupedList>
      {#each explanation.blocking.work as item (item.kind + (item.id ?? '') + (item.eventId ?? ''))}
        <GroupedListItem href={item.eventId ? eventHref(item.eventId) : href('task-queue', { queue })} titleLines={2}>
          {#snippet title()}{pendingKindText[item.kind]}{#if item.id}{' '}<code>{item.id}</code>{/if}{/snippet}
          {#snippet subtitle()}
            {@const allowed = item.kind === 'activity' && item.id ? maximumAttempts(runs[runId], item.id) : null}
            <span class="facts">
              {#if allowed && item.attempt}<AttemptsIndicator made={item.attempt} {allowed} />{/if}
              <span>{item.state}{item.attempt ? `, attempt ${item.attempt}${allowed ? ` of ${allowed}` : allowed === 0 ? ', retries without limit' : ''}` : ''}</span>
              {#if item.eventId}<code>#{item.eventId}</code>{/if}
            </span>
          {/snippet}
        </GroupedListItem>
      {/each}
    </GroupedList>
  {:else if explanation.blocking.state === 'unknown'}
    <Text as="p">Describe lists no pending Workflow Task, Activity, Timer, Child Workflow or Nexus operation. The code may be waiting on a Signal, an Update or a condition. <Link href={href('run-messages', { run: runId })}>Ask the run</Link></Text>
  {:else if explanation.blocking.state === 'paused'}
    <Text as="p">Temporal schedules no new Workflow Tasks while a run is paused, so nothing is pending. <Link href={href('run-actions', { run: runId, action: 'pause' })}>Resume it from Actions</Link></Text>
  {:else}
    <Text>This run is closed, so nothing is pending.</Text>
  {/if}
</Section>

{#if between}{@render between()}{/if}

{#if cited.length}
  <Section title="Recent events it cites" level={2}>
    <GroupedList>
      {#each cited as event (event.eventId)}
        <GroupedListItem href={eventHref(event.eventId)}>
          {#snippet lead()}<code>#{event.eventId}</code>{/snippet}
          {#snippet title()}{event.type}{/snippet}
          {#snippet subtitle()}+{seconds(event.at)}{/snippet}
        </GroupedListItem>
      {/each}
    </GroupedList>
    <Text as="p" class="more"><Link href={href('run-history', { run: runId })}>View the whole History</Link></Text>
  </Section>
{/if}

<Text variant="caption" as="p">
  Source: <code>workflow.explain</code> at +{seconds(at)}{history.state === 'complete' ? `, History read in full (${history.eventCount} events)` : history.state === 'partial' ? `, History read to Event ${history.lastEventId}` : ''}. Open Activities come from Describe, because the History records an Activity's start only once its attempt ends.
</Text>

<style>
  /* The caption under this line paints over the padding an inline link draws, so on a touch screen the link is a block of its own height (44px). */
  @media (pointer: coarse) { :global(.more a.cinder-link:only-child) { display: inline-block; padding-block: 13px; } }
  .facts { display: inline-flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
</style>

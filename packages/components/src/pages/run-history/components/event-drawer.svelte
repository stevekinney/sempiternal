<script lang="ts">
  // One event, opened from the log or the timeline: its time, what it is about, the run it leads
  // to and its raw attributes. A Cinder Drawer, never a form inside the list that opened it: a
  // panel beside the list at 900px and wider (the shell makes room, as it does for a review) and a
  // modal sheet from the bottom below that. The row that opened it stays marked in the list, and the
  // panel closes with the drawer's own X. Its identifiers are monospace, so the title is a custom
  // header over the drawer's accessible name.
  import { MediaQuery } from 'svelte/reactivity';
  import {
    Drawer,
    DescriptionList,
    PayloadInspector,
  } from '@lostgradient/cinder';
  import type { HistoryEvent } from 'temporal-web';
  import { holdReviewPanel } from '../../../lib/review-panel.svelte.js';
  import { elapsed } from '../../../lib/run/run-derivations.js';
  import {
    summaryText,
    type HistoryRow,
    type RelatedRun,
  } from '../../../lib/run/history-events.js';
  import { shortRun } from '../../../lib/run/identifiers.js';

  let {
    event,
    row,
    at,
    related,
    relatedHref,
    numbered,
    onclose,
  }: {
    event: HistoryEvent;
    row: HistoryRow;
    /** Milliseconds from the start of the run. */
    at: number;
    related: RelatedRun | undefined;
    relatedHref: string | undefined;
    /**
     * Whether the title says the event's number. The log marks the row that opened the event and
     * already says its number there, so the title leaves it out; the timeline has no row to say it.
     */
    numbered: boolean;
    onclose: () => void;
  } = $props();

  let open = $state(true);
  // A panel beside the list at 900px and wider, a sheet from the bottom below that. The drawer is
  // opened by a person (or an address) after the page has read its events, so it never renders on
  // the server and its first paint is already the right one.
  const sheet = new MediaQuery('max-width: 899px', false);
  const medium = new MediaQuery('max-width: 1279px', false);

  $effect(() => {
    if (!open) onclose();
  });
  // A sheet covers the page and leaves no room to keep; a panel beside the list does.
  $effect(() => (sheet.current ? undefined : holdReviewPanel()));

  // A child's summary is its workflow ID, which the link row below names and leads to, so the
  // panel says it once.
  const summaryIsTheLink = $derived(
    related !== undefined && summaryText(row.summary) === related.workflowId,
  );
  // A run of this workflow is named by its run; another workflow by its ID.
  const relatedValue = $derived.by(() => {
    if (related === undefined) return undefined;
    const sameWorkflow =
      related.relation === 'Continued as' ||
      related.relation === 'Continued from';
    return sameWorkflow && related.runId !== undefined
      ? `Run ${shortRun(related.runId)}`
      : related.workflowId;
  });
</script>

<Drawer
  bind:open
  id="event-detail"
  title={`Event ${event.eventId}, ${row.typeLabel}`}
  ariaLabelledby="event-detail-title"
  placement={sheet.current ? 'bottom' : 'right'}
  modal={sheet.current}
  size={medium.current ? 'sm' : 'md'}
  closeIconLabel="Close event"
>
  {#snippet header()}
    <h2 id="event-detail-title" class="title">
      {#if numbered}<code>#{event.eventId}</code>{' '}{/if}{row.typeLabel}
    </h2>
  {/snippet}
  <div class="body">
    <DescriptionList
      stack
      items={[
        { term: 'Time', definition: `+${elapsed(at)}` },
        ...(row.summary.length === 0 || summaryIsTheLink
          ? []
          : [{ term: 'Summary', definition: summary as never }]),
        ...(related === undefined || relatedValue === undefined
          ? []
          : [
              {
                term: related.relation,
                definition: { type: 'code' as const, value: relatedValue },
                ...(relatedHref === undefined ? {} : { href: relatedHref }),
              },
            ]),
      ]}
    />
    <PayloadInspector
      value={event.attributes}
      label="Raw event"
      initialDepth={2}
    />
  </div>
</Drawer>

{#snippet summary()}
  {#each row.summary as part, index (index)}{#if part.code}<code>
        {part.text}
      </code>{:else}{part.text}{/if}{/each}
{/snippet}

<style>
  .title {
    margin: 0;
    font-size: var(--cinder-text-lg);
    font-weight: 600;
    overflow-wrap: anywhere;
    min-inline-size: 0;
  }
  .body {
    display: grid;
    gap: var(--cinder-space-4);
    min-inline-size: 0;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

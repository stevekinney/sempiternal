<script lang="ts">
  import type { Snippet } from 'svelte';
  // Every command sent through this app and what Temporal shows about it. Workflow starts come from
  // the receipts the host keeps; everything else comes from this tab's own command history.
  import { onMount } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import {
    Callout,
    PageHeader,
    Segment,
    SegmentedControl,
    Text,
    Timeline,
  } from '@lostgradient/cinder';
  import CapabilityReason from '../../components/capability-reason.svelte';
  import ErrorMessage from '../../components/error-message.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { hostEnables } from '../../lib/capability.js';
  import JournalEntryView from './components/journal-entry.svelte';
  import {
    entryFromStartReceipt,
    entryFromTabCommand,
    matchesFilter,
    orderEntries,
    timeLabels,
    type JournalEntry,
    type JournalFilter,
  } from './journal-model.js';
  import { createReceiptJournal } from './resources/receipt-journal.svelte.js';
  import { tabCommandHistory } from '../../resources/tab-command-history.svelte.js';

  const host = getTemporalUiHost();
  const transport = getTemporalTransport();
  const connectionId = $derived(host().scope.connectionId);

  const journal = createReceiptJournal({
    transport: () => transport(),
    connectionId: () => connectionId,
  });
  $effect(() => journal.activate());
  onMount(() => tabCommandHistory.load());

  let filter = $state<JournalFilter>('all');

  const receiptState = $derived(journal.state);
  const receiptsAvailable = $derived(receiptState.phase === 'ready');
  const entries = $derived(
    orderEntries([
      ...tabCommandHistory.commands
        .filter((command) => command.connectionId === connectionId)
        .map(entryFromTabCommand),
      ...(receiptState.phase === 'ready'
        ? receiptState.receipts.map((receipt) =>
            entryFromStartReceipt(receipt, connectionId),
          )
        : []),
    ]),
  );
  const shown = $derived(
    entries
      .filter((entry) => matchesFilter(entry, filter))
      .map((entry) => ({
        id: entry.id,
        title: entry.title,
        tone: toneOfState(entry.state),
        ...timeLabels(entry),
        entry,
      })),
  );

  function toneOfState(
    word: string,
  ): 'info' | 'success' | 'warning' | 'error' | 'pending' {
    if (word === 'Accepted' || word === 'Observed') return 'success';
    // A rejection is neutral, like the prototype's: the Rejected badge already carries the colour,
    // and a rejected command is a record to read, not an alarm on the rail.
    if (word === 'Rejected') return 'pending';
    if (word === 'Failed') return 'error';
    if (word === 'Unknown' || word === 'Unconfirmed') return 'warning';
    return 'info';
  }

  /** Whether receipts may exist that this page could not read, so an empty list proves nothing. */
  const receiptsUnread = $derived(
    receiptState.phase === 'failed' ||
      receiptState.phase === 'held-back' ||
      (receiptState.phase === 'ready' && receiptState.failures.length > 0),
  );

  const byId = (id: string): JournalEntry | undefined =>
    entries.find((entry) => entry.id === id);
</script>

<PageHeader
  headingLevel={1}
  title="Command journal"
  description="Every command you sent, its outcome, and what Temporal shows about it."
/>

<!-- No control over an empty list: the filter shows once there is something to filter. -->
{#if entries.length > 0}
  <div class="filter">
    <SegmentedControl id="journal-filter" label="Show" bind:value={filter}>
      <Segment value="all">All</Segment>
      <Segment value="open">Not yet observed</Segment>
      <Segment value="rejected">Rejected</Segment>
    </SegmentedControl>
  </div>
{/if}

{#if receiptState.phase === 'missing'}
  <Callout variant="neutral" title="Receipts are not configured here">
    This host has no receipt store, so Workflow starts, exact-Run Updates, and
    batch starts and stops are kept only by this app, like every other command.
    {hostEnables('receipt.inspect-write')} Inspecting a write receipt is not available
    until then.
  </Callout>
{:else if receiptState.phase === 'held-back'}
  <CapabilityReason
    kind={receiptState.kind}
    operation="receipt.list"
    observedAt={receiptState.observedAt}
  />
{:else if receiptState.phase === 'failed'}
  <Callout variant="warning" title="Receipts could not be read">
    <ErrorMessage
      message={receiptState.error.message}
      code={receiptState.error.code}
    >
      The namespaces of this connection could not be listed. Commands this tab
      sent are still shown.
    </ErrorMessage>
  </Callout>
{:else}
  <div class="measure">
    <Text variant="caption" as="p">
      A receipt backs Workflow starts, exact-Run Updates, and batch starts and
      stops. Everything else is kept only by this app, so a different browser
      will not see it. What Temporal shows is evidence now, not proof that the
      command caused it.
    </Text>
    {#if shown.some((entry) => entry.entry.write !== undefined)}
      <Text variant="caption" as="p">
        A write's local evidence is the host's own record, not Temporal's:
        Prepared was written before the send, Accepted once Temporal
        acknowledged it. The host also keeps an input digest with each receipt.
      </Text>
    {/if}
  </div>
  {#if receiptState.phase === 'ready'}
    {#each receiptState.failures as failure (failure.namespace)}
      <Callout
        variant="warning"
        title={`Receipts for ${failure.namespace} could not be read`}
      >
        <ErrorMessage
          message={failure.error.message}
          code={failure.error.code}
        />
      </Callout>
    {/each}
  {/if}
{/if}

<StateGate
  state={receiptState.phase === 'loading'
    ? 'loading'
    : shown.length === 0
      ? 'empty'
      : 'loaded'}
  noun="commands"
  shape={{
    kind: 'blocks',
    // An entry is a title, a line of badges, a sentence and a few facts, so each placeholder is a
    // short card and the three together read as the first entries of the list.
    spaced: true,
    blocks: Array.from({ length: 4 }, () => ({
      height: [140, 140] as [number, number],
      lines: 4,
      as: 'card' as const,
    })),
  }}
  empty={{
    title:
      filter !== 'all'
        ? 'Nothing matches this filter'
        : receiptsUnread
          ? 'No commands from this tab'
          : 'No commands yet',
    description:
      filter !== 'all'
        ? 'Commands exist, but none of them has this outcome.'
        : receiptsUnread
          ? 'This tab has sent none. Workflow starts the host keeps receipts for may exist, but they could not be read.'
          : 'A signal, a batch or any other command you send from this app appears here with its outcome.',
    kind: filter !== 'all' ? 'filtered' : 'first-use',
    onClearFilters: () => (filter = 'all'),
    icon: emptyIcon as Snippet,
  }}
>
  <div class="journal">
    <Timeline entries={shown} label="Commands">
      {#snippet children(timelineEntry)}
        {@const item = byId(timelineEntry.id)}
        {#if item}
          <JournalEntryView entry={item} {receiptsAvailable} />
        {/if}
      {/snippet}
    </Timeline>
  </div>
</StateGate>

{#snippet emptyIcon()}
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="m5 8 4 4-4 4M12 17h7" />
  </svg>
{/snippet}

<style>
  /* Cinder gives the control a -3px block margin that would pull it 3px into the step above it. It
     sits on the block step like any block. A page style: the override budget is full. */
  .filter :global(.cinder-segmented-control-container) {
    margin-block: 0;
  }
  /* On a touch screen each choice is a 44px target on its own face, like the buttons under each
     entry, and not a smaller face with a hit region drawn around it. */
  @media (any-pointer: coarse) {
    .filter :global([role='radio']) {
      min-block-size: var(--cinder-touch-target-min, 2.75rem);
    }
  }

  /* The page's one line of running text holds to the measure of the entries under it, the same
     80 characters of the page's small text, which is about ninety of a caption's. The width is set
     here, in that font, and the caption inside keeps its own. */
  .measure {
    display: grid;
    gap: var(--cinder-space-2);
    max-inline-size: 80ch;
    font-size: var(--cinder-text-sm);
  }

  /* The entry's title is the loudest line: the timeline draws it at the size of the entry's own
     text, so it is raised one step and made semibold, and the entry's text is lowered below it. */
  .journal :global(.cinder-timeline-item__title) {
    font-size: var(--cinder-text-md);
    font-weight: var(--cinder-font-semibold);
  }

  /* The time always sits beside the title, as the prototype draws it, at every width. The timeline
     lets its header wrap, so at the louder title size a long title dropped the time onto its own
     line while a short one kept it beside, and the headers did not line up. The header stays on one
     line and the title wraps inside its own column instead. */
  .journal :global(.cinder-timeline-item__header) {
    flex-wrap: nowrap;
    align-items: baseline;
  }
  .journal :global(.cinder-timeline-item__time) {
    flex: none;
    white-space: nowrap;
  }
  .journal :global(.cinder-timeline-item__title) {
    min-inline-size: 0;
    overflow-wrap: anywhere;
  }
</style>

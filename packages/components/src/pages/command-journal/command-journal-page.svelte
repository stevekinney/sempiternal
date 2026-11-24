<script lang="ts">
  // Every command sent through this app and what Temporal shows about it. Workflow starts come from
  // the receipts the host keeps; everything else comes from this tab's own command history.
  import { onMount } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import {
    Callout,
    EmptyState,
    PageHeader,
    Segment,
    SegmentedControl,
    Text,
    Timeline,
  } from '@lostgradient/cinder';
  import CapabilityReason from '../../components/capability-reason.svelte';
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

  function toneOfState(word: string): 'info' | 'success' | 'warning' | 'error' {
    if (word === 'Accepted' || word === 'Observed') return 'success';
    if (word === 'Rejected' || word === 'Failed') return 'error';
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

<SegmentedControl id="journal-filter" label="Show" bind:value={filter}>
  <Segment value="all">All</Segment>
  <Segment value="open">Not yet observed</Segment>
  <Segment value="rejected">Rejected</Segment>
</SegmentedControl>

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
    The namespaces of this connection could not be listed:
    {receiptState.error.message} Commands this tab sent are still shown.
  </Callout>
{:else}
  <Text variant="caption" as="p">
    Workflow starts, exact-Run Workflow Updates, and batch starts and stops are
    backed by a receipt the host keeps. Signals, terminations and the rest are
    kept only by this app, so a different browser will not see them. A receipt
    store belongs to one principal on one connection. Another caller's writes
    are not journaled by it, and inspecting it is refused as forbidden.
  </Text>
  {#if receiptState.phase === 'ready'}
    {#each receiptState.failures as failure (failure.namespace)}
      <Callout
        variant="warning"
        title={`Receipts for ${failure.namespace} could not be read`}
      >
        {failure.error.message}
      </Callout>
    {/each}
  {/if}
{/if}

{#if receiptState.phase === 'loading'}
  <Text variant="caption" as="p">Reading the receipts this host keeps.</Text>
{/if}

{#if shown.length === 0 && receiptState.phase !== 'loading'}
  <EmptyState
    headingLevel={2}
    title={filter !== 'all'
      ? 'Nothing matches this filter'
      : receiptsUnread
        ? 'No commands from this tab'
        : 'No commands yet'}
    description={filter !== 'all'
      ? 'Choose All to see every command.'
      : receiptsUnread
        ? 'This tab has sent none. Workflow starts the host keeps receipts for may exist, but they could not be read.'
        : 'Commands you send from this app appear here, with what Temporal shows about each.'}
  />
{:else}
  <Timeline entries={shown} label="Commands">
    {#snippet children(timelineEntry)}
      {@const item = byId(timelineEntry.id)}
      {#if item}
        <JournalEntryView entry={item} {receiptsAvailable} />
      {/if}
    {/snippet}
  </Timeline>
{/if}

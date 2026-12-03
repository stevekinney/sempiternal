<script lang="ts">
  import StateGate from '../components/state-gate.svelte';
  import StatusText from '../components/status-text.svelte';
  import { Badge, Button, Callout, DescriptionList, Link, PageHeader, Segment, SegmentedControl, Text, Timeline } from '@lostgradient/cinder';
  import StatusBadge from '../components/status-badge.svelte';
  import { executionsHref, href, runHref, taskQueueHref } from '../links';
  import { resetRunId } from '../sample';
  import { journalEntries, type JournalEntry } from '../sample-plans';
  import { deepLink } from '../state.svelte';
  import { extraJournalEntries, hostEnables, journalDetails, journalWrites, reconcileOverrides, writeReceiptCopy } from '../sample-operator';

  // What each command acted on, so the journal leads to the target of every command.
  const targets: Record<string, { label: string; code: string; href: string }[]> = {
    j10: [{ label: 'Batch', code: 'signal-reprice', href: href('batches', { batch: 'signal-reprice' }) }],
    j9: [{ label: 'Run', code: 'contract-mwocu55m', href: runHref({ workflowId: 'contract-mwocu55m' }) }],
    j8: [{ label: 'Batch', code: 'terminate-stuck-approvals', href: href('batches', { batch: 'terminate-stuck-approvals' }) }],
    j7: [{ label: 'Workflow', code: 'order-ord-064', href: executionsHref("WorkflowId = 'order-ord-064'") }],
    j6: [{ label: 'Run', code: 'order-ord-063', href: runHref({ workflowId: 'order-ord-063' }) }],
    j5: [{ label: 'Run', code: 'order-ord-061', href: runHref({ workflowId: 'order-ord-061' }, 'run-messages') }],
    j4: [{ label: 'Run', code: 'contract-mwocu55m', href: runHref({ workflowId: 'contract-mwocu55m' }) }],
    j3: [{ label: 'Run', code: 'order-mwocumce-ord-047', href: runHref({ workflowId: 'order-mwocumce-ord-047' }) }],
    j2: [
      { label: 'Reset run', code: 'activityShapes-mwoadtl4-i73y', href: runHref({ workflowId: 'activityShapes-mwoadtl4-i73y' }, 'run-history') },
      { label: 'New run', code: '…a184a6', href: runHref({ workflowId: 'activityShapes-mwoadtl4-i73y', runId: resetRunId }) },
    ],
    j1: [
      { label: 'Deployment', code: 'orders', href: href('deployments') },
      { label: 'Task queue', code: 'orders', href: taskQueueHref('orders') },
    ],
  };

  // What `receipt.reconcile` returns for each entry: the evidence Temporal shows now, never proof of cause.
  const reconciled = (entry: JournalEntry): { title: string; body: string; link?: { label: string; href: string } } => {
    if (reconcileOverrides[entry.id]) return { ...reconcileOverrides[entry.id], link: { label: 'Open the batch', href: targets.j10[0].href } };
    switch (entry.reconcile) {
      case 'observed-run':
        return entry.id === 'j3'
          ? { title: 'Temporal shows the run closed', body: 'Run order-mwocumce-ord-047 is closed as Terminated.', link: { label: 'Open the run', href: targets.j3[0].href } }
          : { title: 'Temporal shows the run open', body: 'The run the receipt names, order-ord-063 …f9c0a2, is open and Running.', link: { label: 'Open the run', href: targets.j6[0].href } };
      case 'observed-update':
        return { title: 'Temporal shows the update completed', body: 'Update amend(9) on contract-mwocu55m is completed.', link: { label: 'Open the run', href: targets.j9[0].href } };
      case 'observed-batch':
        return { title: 'Temporal shows the batch running', body: 'Batch terminate-stuck-approvals is running: 40 of 60 handled, 1 failed.', link: { label: 'Open the batch', href: targets.j8[0].href } };
      case 'missing-run-id':
        return { title: 'Unresolved: no run ID', body: 'The receipt never recorded which run accepted the start, so there is no exact run to read. Search the Workflow ID in Executions to see whether a run exists.', link: { label: 'Search order-ord-064', href: targets.j7[0].href } };
      case 'not-found':
        return { title: 'Unresolved: not found', body: 'Temporal has no update with this ID on that run. That fits a rejection by the validator, which records no event.' };
      default:
        return { title: '', body: '' };
    }
  };

  let filter = $state('all');
  /** Whether this host keeps Workflow start receipts. Without a receipt directory it does not. */
  let receipts = $state(deepLink.parameters.receipts === 'none' ? 'none' : 'directory');
  let checked = $state<Record<string, boolean>>({});
  /** Whether the local receipt was inspected, as `receipt.inspect-write` reads it. */
  let inspected = $state<Record<string, boolean>>({});

  // Without a receipt directory a start is kept by this app like any other command, so an
  // unconfirmed one can only say it is unknown.
  const all = [...extraJournalEntries, ...journalEntries].map((entry) => (journalDetails[entry.id] ? { ...entry, detail: journalDetails[entry.id] } : entry)).sort((a, b) => b.at.localeCompare(a.at));
  const entries = $derived(
    all.map((entry) => (receipts === 'none' && entry.receipt ? { ...entry, receipt: undefined, state: entry.receipt.acceptance === 'unconfirmed' ? 'Unknown' : 'Not yet observed', tone: entry.receipt.acceptance === 'unconfirmed' ? ('warning' as const) : ('info' as const) } : entry)),
  );
  const shown = $derived(
    entries
      .filter((entry) => filter === 'all' || (filter === 'open' ? ['Not yet observed', 'Unknown', 'Unconfirmed'].includes(entry.state) : entry.state === 'Rejected'))
      .map((entry) => ({ id: entry.id, datetime: entry.at, timestamp: entry.time, title: entry.title, tone: entry.tone, detail: entry.detail, state: entry.state, entry })),
  );
</script>

<PageHeader headingLevel={1} title="Command journal" description="Every command you sent, its outcome, and what Temporal shows about it. Examples." />

<SegmentedControl id="journal-filter" label="Show" bind:value={filter}>
  <Segment value="all">All</Segment>
  <Segment value="open">Not yet observed</Segment>
  <Segment value="rejected">Rejected</Segment>
</SegmentedControl>

<SegmentedControl id="journal-host" label="Example host" bind:value={receipts}>
  <Segment value="directory">Keeps start receipts</Segment>
  <Segment value="none">No receipt directory</Segment>
</SegmentedControl>

{#if receipts === 'none'}
  <Callout variant="neutral" title="Receipts are not configured here">
    This host has no receipt store, so Workflow starts, exact-Run Updates, and batch starts and stops are kept only by this app, like every other command. {hostEnables('receipt.inspect-write')} Inspecting a write receipt is not available until then.
  </Callout>
{:else}
  <Text variant="caption" as="p">A receipt backs Workflow starts, exact-Run Updates, and batch starts and stops. Everything else is kept only by this app. What Temporal shows is evidence now, not proof that the command caused it.</Text>
{/if}

<StateGate
  noun="commands"
  shape={{ kind: 'blocks', blocks: Array.from({ length: 10 }, () => ({ height: [268, 323] as [number, number], lines: 3 })) }}
  empty={{ title: 'No commands yet', description: 'A signal, a batch or any other command you send from here appears with its outcome.', icon: '<path d="m5 8 4 4-4 4M12 17h7" />' }}
>
<Timeline entries={shown} label="Commands">
  {#snippet children(entry)}
    {@const item = shown.find((row) => row.id === entry.id)?.entry}
    {#if item}
      {@const result = reconciled(item)}
      <div class="entry">
        <span class="badges">
          <StatusBadge word={item.state} />
          {#if journalWrites[item.id] && receipts !== 'none'}<Badge size="sm" variant="neutral">Local receipt: {writeReceiptCopy[journalWrites[item.id].state].label.toLowerCase()}</Badge>{:else if journalWrites[item.id]}<Badge size="sm" variant="neutral">Kept by this app</Badge>{:else if item.receipt}<Badge size="sm" variant="neutral">Local receipt{item.receipt.acceptance === 'accepted' ? ', run recorded' : ', no run recorded'}</Badge>{:else}<Badge size="sm" variant="neutral">Kept by this app</Badge>{/if}
        </span>
        <Text><StatusText text={item.detail} /></Text>
        <span class="targets">
          {#each targets[item.id] ?? [] as target (target.label)}
            <span><Text variant="caption" as="span">{target.label}</Text> <Link href={target.href}><code>{target.code}</code></Link></span>
          {/each}
        </span>
        {#if journalWrites[item.id] && receipts !== 'none'}
          {@const write = journalWrites[item.id]}
          <DescriptionList
            stack
            items={[
              { term: 'Write', definition: { type: 'code', value: write.operation } },
              ...write.identity.map((part) => ({ term: part.term, definition: { type: 'code' as const, value: part.definition } })),
              { term: 'Local evidence', definition: write.state === 'not-found' ? 'None' : `${writeReceiptCopy[write.state].label}${write.observedAt ? `, ${write.observedAt}` : ''}` },
              ...(write.state === 'not-found' ? [] : [{ term: 'Input digest', definition: 'Kept by the host with the receipt' }]),
            ]}
          />
        {/if}
        {#if item.reconcile === 'none'}
          <!-- Nothing to check: the "Kept by this app" badge already says so. -->
        {:else if !checked[item.id]}
          <div class="checks">
            {#if journalWrites[item.id] && receipts !== 'none'}<Button variant="secondary" size="sm" label="Inspect the local receipt" aria-label={`Inspect the local receipt for ${item.title}`} onclick={() => (inspected[item.id] = true)} />{/if}
            <Button variant="secondary" size="sm" label="Check what Temporal shows" aria-label={`Check what Temporal shows for ${item.title}`} onclick={() => (checked[item.id] = true)} />
          </div>
          {#if inspected[item.id] && journalWrites[item.id]}
            {@const write = journalWrites[item.id]}
            <Text variant="caption" as="p">{writeReceiptCopy[write.state].label}: {writeReceiptCopy[write.state].body}</Text>
          {/if}
        {:else}
          {#if journalWrites[item.id] && receipts !== 'none'}
            {@const write = journalWrites[item.id]}
            <Text variant="caption" as="p">{writeReceiptCopy[write.state].label}: {writeReceiptCopy[write.state].body}</Text>
          {/if}
          <Callout variant="neutral" title={result.title}>
            {result.body}{#if result.link} <Link href={result.link.href}>{result.link.label}</Link>{/if}
          </Callout>
        {/if}
      </div>
    {/if}
  {/snippet}
</Timeline>
</StateGate>

<style>
  .entry { max-inline-size: 90ch; display: grid; gap: var(--cinder-space-2); justify-items: start; }
  .badges { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
  .checks { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); }
  .targets { display: flex; flex-wrap: wrap; gap: var(--cinder-space-1) var(--cinder-space-4); align-items: baseline; }
  code { font-family: var(--cinder-font-mono); }
</style>

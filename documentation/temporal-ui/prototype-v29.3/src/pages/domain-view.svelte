<script lang="ts">
  import StatusBadge from '../components/status-badge.svelte';
  import { Badge, Button, DataList, Link, PageHeader, Section, Segment, SegmentedControl, Spotlight, StackedListItem, Text } from '@lostgradient/cinder';
  import { runHref } from '../links';
  import { orderQueue } from '../sample';

  // Each order is one run of the order workflow, whose ID carries the order's.
  const runOf = (id: string) => runHref({ workflowId: `order-${id}` });

  let filter = $state('waiting');
  let decided = $state<Record<string, string>>({});
  const waiting = $derived(orderQueue.filter((order) => !decided[order.id]));
  const head = $derived(waiting[0]);
  const byId = new Map(orderQueue.map((order) => [order.id, order]));
  const short = (reason: string) => (reason.startsWith('Total above') ? 'Above $400' : reason.startsWith('New customer') ? 'New customer' : reason);
</script>

<PageHeader headingLevel={1} title="Orders" description="The order workflow, shown in its own terms through its message contract. Examples." />

<SegmentedControl id="order-filter" label="Show" bind:value={filter}>
  <Segment value="waiting">Waiting on you ({waiting.length})</Segment>
  <Segment value="decided">Decided ({Object.keys(decided).length})</Segment>
</SegmentedControl>

{#if filter === 'waiting'}
  {#if head}
    <Spotlight value={`${head.amount} from ${head.customer}`} status="warning" statusLabel={`Order ${head.id}, waiting ${head.waiting}`}>
      {#snippet caveat()}{head.reason}{/snippet}
      {#snippet action()}
        <div class="row">
          <Button variant="primary" label="Approve" onclick={() => (decided = { ...decided, [head.id]: 'Approved' })} />
          <Button variant="secondary" label="Reject" onclick={() => (decided = { ...decided, [head.id]: 'Rejected' })} />
        </div>
      {/snippet}
    </Spotlight>
    <Text variant="caption">Approve and Reject send the order workflow's approve or reject signal. <Link href={runOf(head.id)}>Open the run behind order {head.id}</Link></Text>
    {#if waiting.length > 1}
      <Section title="Next" level={2}>
        <DataList items={waiting.slice(1)} key={(order: (typeof orderQueue)[number]) => order.id}>
          {#snippet children(order: (typeof orderQueue)[number])}
            <StackedListItem href={runOf(order.id)}>
              {#snippet title()}<span class="line"><strong>{order.amount}</strong> {order.customer}</span>{/snippet}
              {#snippet meta()}<span class="line"><Badge size="sm" variant="warning">{short(order.reason)}</Badge><span>Order {order.id}, waiting {order.waiting}</span></span>{/snippet}
            </StackedListItem>
          {/snippet}
        </DataList>
      </Section>
    {/if}
  {:else}
    <Text>Nothing is waiting on you.</Text>
  {/if}
{:else if Object.keys(decided).length}
  <DataList items={Object.entries(decided)} key={(entry: [string, string]) => entry[0]}>
    {#snippet children(entry: [string, string])}
      <StackedListItem href={runOf(entry[0])}>
        {#snippet title()}<span class="line"><strong>{byId.get(entry[0])?.amount}</strong> {byId.get(entry[0])?.customer}</span>{/snippet}
        {#snippet meta()}<span class="line"><StatusBadge word={entry[1]} /><span>Order {entry[0]}</span></span>{/snippet}
      </StackedListItem>
    {/snippet}
  </DataList>
{:else}
  <Text>You haven't decided any orders yet.</Text>
{/if}

<style>
  .row, .line { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; }
  .line { gap: var(--cinder-space-2); }
</style>

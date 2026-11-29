<script lang="ts">
  import StatusBadge from '../components/status-badge.svelte';
  import StateGate from '../components/state-gate.svelte';
  import ExampleControls from '../components/example-controls.svelte';
  import { Badge, Button, DataList, DescriptionList, Link, PageHeader, Section, Segment, SegmentedControl, Select, Spotlight, StackedListItem, Text } from '@lostgradient/cinder';
  import { executionsHref, runHref } from '../links';
  import { closedOrders, orderQueue } from '../sample';
  import { deepLink } from '../state.svelte';

  // Each order is one run of the order workflow, whose ID carries the order's.
  const runOf = (id: string) => runHref({ workflowId: `order-${id}` });
  const ordersQuery = "WorkflowType = 'order'";

  // Example: what a decision gets, and whether the type has a registered contract.
  let signalExample = $state<'sent' | 'first' | 'fails'>(deepLink.parameters.signal === 'first' ? 'first' : deepLink.parameters.signal === 'fails' ? 'fails' : 'sent');
  let contract = $state(deepLink.parameters.contract !== 'none');
  let filter = $state(deepLink.parameters.tab === 'decided' ? 'decided' : 'waiting');
  let decided = $state<{ id: string; outcome: string; at: string }[]>([]);
  let sending = $state<null | 'Approved' | 'Rejected'>(null);
  let result = $state<null | { text: string; code?: string }>(null);
  const waiting = $derived(orderQueue.filter((order) => !decided.some((entry) => entry.id === order.id)));
  const head = $derived(waiting[0]);
  const byId = new Map(orderQueue.map((order) => [order.id, order]));
  const short = (reason: string) => (reason.startsWith('Total above') ? 'Above $400' : reason.startsWith('New customer') ? 'New customer' : reason);
  let timer: ReturnType<typeof setTimeout>;
  $effect(() => () => clearTimeout(timer));

  function decide(outcome: 'Approved' | 'Rejected') {
    if (!head || sending) return;
    const order = head;
    sending = outcome;
    result = null;
    timer = setTimeout(() => {
      sending = null;
      if (signalExample === 'sent') {
        decided = [{ id: order.id, outcome, at: 'Nov 20, 21:44' }, ...decided];
        result = { text: `${outcome} order ${order.id}. The ${outcome === 'Approved' ? 'approve' : 'reject'} signal was sent.` };
      } else if (signalExample === 'first') {
        decided = [{ id: order.id, outcome: 'Approved', at: 'Nov 20, 21:43' }, ...decided];
        result = { text: `Order ${order.id} was decided by ops-oncall a moment ago, so your signal was not sent.`, code: 'CONFLICT' };
      } else {
        result = { text: `The ${outcome === 'Approved' ? 'approve' : 'reject'} signal for order ${order.id} was not sent. Try again.`, code: 'UNAVAILABLE' };
      }
    }, 600);
  }
  const decidedRows = $derived([
    ...decided.map((entry) => ({ id: entry.id, customer: byId.get(entry.id)?.customer ?? '', amount: byId.get(entry.id)?.amount ?? '', outcome: entry.outcome, at: entry.at, by: entry.outcome === 'Approved' && signalExample === 'first' ? '' : 'you' })),
    ...closedOrders,
  ]);
</script>

<PageHeader headingLevel={1} title="Orders">
  {#snippet description()}{filter === 'decided' ? 'Orders already decided' : 'Orders waiting for a decision'}. Workflow type <code>order</code>.{/snippet}
</PageHeader>

<ExampleControls>
  <Select id="signal-example" size="sm" label="Example: what a decision gets" value={signalExample} onValueChange={(next: string) => (signalExample = next as typeof signalExample)} options={[{ value: 'sent', label: 'The signal is sent' }, { value: 'first', label: 'Another person decided first' }, { value: 'fails', label: 'The signal is not sent' }]} />
  <Select id="contract-example" size="sm" label="Example: the workflow type" value={contract ? 'registered' : 'none'} onValueChange={(next: string) => (contract = next === 'registered')} options={[{ value: 'registered', label: 'Has a registered contract' }, { value: 'none', label: 'Has no registered contract' }]} />
</ExampleControls>

{#if !contract}
  <Section title="No domain view for this workflow type" level={2}>
    <Text as="p">Its message contract is not registered, so there are no orders to decide here. <Link href={executionsHref(ordersQuery)}>See its runs in Executions</Link></Text>
  </Section>
{:else}
<StateGate
  noun="orders"
  shape={{ kind: 'blocks', spaced: true, blocks: [{ height: [38, 38], lines: 1 }, { height: [330, 330, 330], lines: 3, as: 'card' }, { height: [171, 220, 185], lines: 2, as: 'grouped' }] }}
  empty={{ title: 'Nothing is waiting on you', description: 'An order that needs a decision appears here.', icon: '<path d="M5 12l4 4 10-10" />', actions: [{ label: 'See all order runs', href: executionsHref(ordersQuery) }] }}
>
  <div class="page">
    <SegmentedControl id="order-filter" label="Show" bind:value={filter}>
      <Segment value="waiting">Waiting on you ({waiting.length})</Segment>
      <Segment value="decided">Decided ({decidedRows.length})</Segment>
    </SegmentedControl>

    {#if filter === 'waiting'}
      {#if head}
        <div class="head">
          <Spotlight value={`${head.amount} from ${head.customer}`} status="warning" statusLabel={`Waiting ${head.waiting}`}>
            {#snippet caveat()}{head.reason}{/snippet}
          </Spotlight>
          <DescriptionList stack items={[{ term: 'Order', definition: { type: 'code', value: head.id }, href: runOf(head.id) }, { term: 'Items', definition: head.items }, { term: 'Ship to', definition: head.shipTo }]} />
          <div class="decision">
            <Button variant="primary" label="Approve" disabled={!!sending} onclick={() => decide('Approved')} />
            <Button variant="secondary" label="Reject" disabled={!!sending} onclick={() => decide('Rejected')} />
            {#if sending}<Text variant="caption" as="span">Sending the {sending === 'Approved' ? 'approve' : 'reject'} signal</Text>{/if}
          </div>
        </div>
      {:else}
        <Text as="p">Nothing is waiting on you. <Link href={executionsHref(ordersQuery)}>See all order runs</Link></Text>
      {/if}
      {#if result}
        <Text as="p" role="status">{result.text}{#if result.code}{' '}<code class="error-code">{result.code}</code>{/if}</Text>
      {/if}
      {#if waiting.length > 1}
        <Section title="Next" level={2}>
          <div class="next">
            <DataList items={waiting.slice(1)} key={(order: (typeof orderQueue)[number]) => order.id}>
              {#snippet children(order: (typeof orderQueue)[number])}
                <StackedListItem href={runOf(order.id)}>
                  {#snippet title()}<span class="line"><strong>{order.amount}</strong> {order.customer}</span>{/snippet}
                  {#snippet meta()}<span class="line"><Badge size="sm" variant="neutral">{short(order.reason)}</Badge><span><code>{order.id}</code>, waiting {order.waiting}</span></span>{/snippet}
                </StackedListItem>
              {/snippet}
            </DataList>
          </div>
        </Section>
      {/if}
    {:else if decidedRows.length}
      <div class="next">
        <DataList items={decidedRows} key={(entry: (typeof decidedRows)[number]) => entry.id}>
          {#snippet children(entry: (typeof decidedRows)[number])}
            <StackedListItem href={runOf(entry.id)}>
              {#snippet title()}<span class="line"><strong>{entry.amount}</strong> {entry.customer}</span>{/snippet}
              {#snippet meta()}<span class="line"><StatusBadge word={entry.outcome} /><span><code>{entry.id}</code>, {entry.at} UTC{#if entry.by}, by {entry.by}{/if}</span></span>{/snippet}
            </StackedListItem>
          {/snippet}
        </DataList>
      </div>
      <Text variant="caption" as="p">From closed order runs, with the outcome the workflow reports. This visit's decisions say you; search does not say who decided a closed run.</Text>
    {:else}
      <Text as="p">No order has been decided yet. <Link href={executionsHref(ordersQuery)}>See all order runs</Link></Text>
    {/if}
  </div>
</StateGate>
{/if}

<style>
  code { font-family: var(--cinder-font-mono); }
  .page { display: grid; gap: var(--cinder-space-5); }
  .head :global(.cinder-description-list) { padding-inline: 0; }
  .head { display: grid; gap: var(--cinder-space-4); max-inline-size: 44rem; }
  .decision { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; justify-content: flex-start; }
  .line { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
  .next { margin-inline: calc(var(--cinder-space-3) * -1); }
</style>

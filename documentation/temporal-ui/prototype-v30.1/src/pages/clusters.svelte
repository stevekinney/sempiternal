<script lang="ts">
  import Address from '../components/address.svelte';
  import FitTable from '../components/fit-table.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { Button, PageHeader } from '@lostgradient/cinder';
  import StateGate from '../components/state-gate.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import { clusters } from '../sample';
  import { samplePlan } from '../sample-plans';
  import { deepLink, prototype } from '../state.svelte';

  const rows = clusters.map((item) => ({
    ...item,
    id: item.name,
    connection: item.connected === 'Yes' ? 'Connected' : 'Disconnected',
    replication: item.replicating === 'Yes' ? 'Replicating' : 'Not replicating',
  }));
  const requested = deepLink.parameters.review;
  let reviewing = $state<string | null>(rows.some((row) => row.name === requested && row.role !== 'This cluster') ? (requested ?? null) : null);
</script>

<PageHeader headingLevel={1} title="Clusters" description="This server and its replication peers. Examples.">
  {#snippet actions()}{#if prototype.example !== 'empty'}<Button variant="primary" size="sm" label="Connect cluster" />{/if}{/snippet}
</PageHeader>

<StateGate
  noun="clusters"
  shape={{ kind: 'table', labels: ['Cluster', 'Role', 'Address', 'Connection', 'Replication', 'Actions'], rows: rows.length, row: [46, 168] }}
  empty={{ title: 'No clusters connected', description: 'Connect a cluster to replicate with this one.', icon: '<circle cx="12" cy="12" r="3" /><circle cx="12" cy="12" r="9" />', actions: [{ label: 'Connect cluster' }] }}
>
<FitTable
  caption="Clusters"
  columns={[
    { key: 'name', label: 'Cluster', rowHeader: true, monospace: true },
    { key: 'role', label: 'Role', custom: true },
    { key: 'address', label: 'Address', custom: true, optional: true },
    { key: 'connection', label: 'Connection', custom: true },
    { key: 'replication', label: 'Replication', custom: true, optional: true },
    { key: 'actions', label: 'Actions', custom: true },
  ]}
  {rows}
  reviewId={reviewing}
>
  {#snippet cell({ row, key, value })}
    {#if key === 'actions'}
      {#if row.role === 'This cluster'}<span class="muted">This server</span>{:else}<ReviewOpener label="Review removal" ariaLabel={`Review removal of ${row.name}`} active={reviewing === row.name} onclick={() => (reviewing = String(row.name))} />{/if}
    {:else if key === 'address'}
      <Address value={String(value)} label="Copy address" />
    {:else}
      <StatusBadge word={String(value)} />
    {/if}
  {/snippet}
</FitTable>
{#if reviewing}
  {#key reviewing}
    <PlanReview prepare={(generation) => samplePlan('cluster.remove', reviewing ?? '', { generation })} onclose={() => (reviewing = null)} />
  {/key}
{/if}
</StateGate>

<style>
  .muted { color: var(--cinder-text-muted); }
</style>

<script lang="ts">
  import Address from '../components/address.svelte';
  import FitTable from '../components/fit-table.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { Badge, Button, PageHeader } from '@lostgradient/cinder';
  import CapabilityReason from '../components/capability-reason.svelte';
  import StateGate from '../components/state-gate.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import { capabilityCopy, capabilityFromLink, entryFor, type CapabilityKind } from '../sample-operator';
  import { samplePlan } from '../sample-plans';
  import { deepLink, prototype } from '../state.svelte';
  import { namespaceHref } from '../links';
  import { namespaces } from '../sample';

  /** The namespace whose deletion is open for review. */

  // `connection.capabilities` for registering and deleting. Registering sends directly; a delete starts from a reviewed plan.
  let capability = $state<CapabilityKind>(capabilityFromLink(deepLink.parameters.capability));
  const held = $derived(capabilityCopy[capability].blocks);
  const heldPlan = $derived(held && capability !== 'plan-required');

  const rows = namespaces.map((item) => ({
    ...item,
    id: item.name,
    nameHref: item.state === 'Registered' ? namespaceHref(item.name) : '',
    archivalUri: item.archival.startsWith('On, to ') ? item.archival.slice('On, to '.length) : '',
  }));
  /** A review opens only for a namespace this list has, and can delete. */
  const requested = deepLink.parameters.review;
  let reviewing = $state<string | null>(rows.some((row) => row.name === requested && row.state === 'Registered') ? (requested ?? null) : null);
</script>

<PageHeader headingLevel={1} title="Namespaces" description="On the local development server. Open one to see what needs you there.">
  {#snippet actions()}{#if prototype.example !== 'empty'}<Button variant="primary" size="sm" label="Register namespace" disabled={held} />{/if}{/snippet}
</PageHeader>

<CapabilityReason bind:kind={capability} operation="namespace.register, namespace.delete" selectable exampleLabel="Example: what this connection reports for registering and deleting namespaces" />

<StateGate
  noun="namespaces"
  shape={{ kind: 'table', labels: ['Namespace', 'State', 'Keeps runs', 'Archives to', 'Description', 'Actions'], rows: rows.length, row: [51, 170] }}
  empty={{ title: 'No namespaces yet', description: 'Register one to start workflows on this server.', icon: '<path d="M4 6h16M4 12h16M4 18h10" />', actions: [{ label: 'Register namespace' }] }}
>
<FitTable
  caption="Namespaces on this server"
  columns={[
    { key: 'name', label: 'Namespace', rowHeader: true },
    { key: 'state', label: 'State', custom: true },
    { key: 'retention', label: 'Keeps runs', optional: 'narrow' },
    { key: 'archival', label: 'Archives to', custom: true, optional: true },
    { key: 'description', label: 'Description', optional: true },
    { key: 'actions', label: 'Actions', custom: true },
  ]}
  {rows}
  reviewId={reviewing}
>
  {#snippet cell({ row, key, value })}
    {#if key === 'state'}
      <StatusBadge word={String(value)} />
    {:else if key === 'actions'}
      {#if row.state === 'Registered'}
        <ReviewOpener label="Review delete" ariaLabel={`Review delete of ${row.name}`} active={reviewing === row.name} disabled={heldPlan} onclick={() => (reviewing = String(row.name))} />
      {:else}
        <span class="muted">Already deleting</span>
      {/if}
    {:else if key === 'archival'}
      {#if row.archivalUri}
        <Address value={String(row.archivalUri)} label="Copy archive address" />
      {:else}
        <span><Badge size="sm">Off</Badge></span>
      {/if}
    {/if}
  {/snippet}
</FitTable>
{#if reviewing}
  {#key reviewing}
    <PlanReview prepare={(generation) => samplePlan('namespace.delete', reviewing ?? '', { generation })} onclose={() => (reviewing = null)} />
  {/key}
{/if}
</StateGate>

<style>
  .muted { color: var(--cinder-text-muted); }
</style>

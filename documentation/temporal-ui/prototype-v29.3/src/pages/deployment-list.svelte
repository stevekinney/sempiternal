<script lang="ts">
  import FitTable from '../components/fit-table.svelte';
  import StateGate from '../components/state-gate.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { Badge, PageHeader } from '@lostgradient/cinder';

  const rows = [
    { id: 'orders', name: 'orders', nameHref: '#deployments', current: '2026.11.13', rollout: 'Ramping 2026.11.20' },
    { id: 'billing', name: 'billing', nameHref: '', current: '2026.11.13', rollout: 'Current' },
  ];
</script>

<PageHeader headingLevel={1} title="Deployments" description="Worker deployments in this namespace. Examples." />

<StateGate
  noun="deployments"
  shape={{ kind: 'table', labels: ['Deployment', 'Current version', 'Rollout'], rows: rows.length, row: [37, 93] }}
  empty={{ title: 'No deployments yet', description: 'A worker deployment appears once a versioned worker polls this namespace.', icon: '<path d="M12 3v12m0 0-4-4m4 4 4-4M5 21h14" />' }}
>
  <FitTable
    caption="Worker deployments"
    columns={[
      { key: 'name', label: 'Deployment', rowHeader: true, monospace: true },
      { key: 'current', label: 'Current version', custom: true },
      { key: 'rollout', label: 'Rollout', custom: true },
    ]}
    {rows}
  >
    {#snippet cell({ key, value })}{#if key === 'current'}<Badge size="sm" monospace>{String(value)}</Badge>{:else}<StatusBadge word={String(value).startsWith('Ramping') ? 'Ramping' : String(value)} />{/if}{/snippet}
  </FitTable>
</StateGate>

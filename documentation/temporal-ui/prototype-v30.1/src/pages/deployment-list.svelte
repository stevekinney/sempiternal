<script lang="ts">
  import FitTable from '../components/fit-table.svelte';
  import StateGate from '../components/state-gate.svelte';
  import { Badge, Link, PageHeader } from '@lostgradient/cinder';
  import { executionsHref, href } from '../links';
  import { deploymentVersions, billingVersions } from '../sample';

  const pinned = (name: string, build: string) => `TemporalWorkerDeploymentVersion = '${name}:${build}' AND ExecutionStatus = 'Running'`;
  const summarize = (name: string, versions: { build: string; status: string; share: string; drainage: string }[]) => {
    const current = versions.find((item) => item.status === 'Current');
    const ramping = versions.find((item) => item.status === 'Ramping');
    const draining = versions.filter((item) => item.status === 'Draining');
    const runs = draining.reduce((total, item) => total + (parseInt(item.drainage, 10) || 0), 0);
    return {
      id: name,
      name,
      nameHref: href('deployments', { deployment: name }),
      current: current?.build ?? '',
      ramping: ramping ? { build: ramping.build, share: ramping.share } : null,
      draining: draining.length ? { count: runs, build: draining[0].build } : null,
    };
  };
  const rows = [summarize('orders', deploymentVersions), summarize('billing', billingVersions)];
</script>

<PageHeader headingLevel={1} title="Deployments" description="Worker deployments in this namespace." />

<StateGate
  noun="deployments"
  shape={{ kind: 'table', labels: ['Deployment', 'Current version', 'Ramping', 'Draining'], rows: rows.length, row: [37, 163], touch: true }}
  empty={{ title: 'No deployments yet', description: 'A deployment appears once a worker starts with a deployment name and build ID.', icon: '<rect x="4" y="5" width="16" height="6" rx="1" /><rect x="4" y="13" width="16" height="6" rx="1" />' }}
>
  <FitTable touchLinks
    caption="Worker deployments"
    columns={[
      { key: 'name', label: 'Deployment', rowHeader: true, monospace: true },
      { key: 'current', label: 'Current version', custom: true },
      { key: 'ramping', label: 'Ramping', custom: true },
      { key: 'draining', label: 'Draining', custom: true },
    ]}
    {rows}
  >
    {#snippet cell({ row, key })}
      {#if key === 'current'}
        <Badge size="sm" monospace>{String(row.current)}</Badge>
      {:else if key === 'ramping'}
        {#if row.ramping}<Link href={href('deployments', { deployment: String(row.name), build: (row.ramping as { build: string }).build })}><code>{(row.ramping as { build: string }).build}</code> at {(row.ramping as { share: string }).share}</Link>{:else}<span class="muted">None</span>{/if}
      {:else if row.draining}
        <Link class="pinned" href={executionsHref(pinned(String(row.name), (row.draining as { build: string }).build))}>{(row.draining as { count: number }).count} runs pinned</Link>
      {:else}
        <span class="muted">None</span>
      {/if}
    {/snippet}
  </FitTable>
</StateGate>

<style>
  .muted { color: var(--cinder-text-muted); }
  code { font-family: var(--cinder-font-mono); }
  @media (pointer: coarse) { :global(a.pinned) { display: inline-flex; align-items: center; min-block-size: 44px; } }
</style>

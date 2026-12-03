<script lang="ts">
  import Address from '../components/address.svelte';
  import FitTable from '../components/fit-table.svelte';
  import { Badge, Button, Link, PageHeader, Text } from '@lostgradient/cinder';
  import StateGate from '../components/state-gate.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import { namespaceHref, taskQueueHref } from '../links';
  import { nexusEndpoints } from '../sample';
  import { samplePlan } from '../sample-plans';
  import { deepLink, prototype } from '../state.svelte';

  // "Namespace payments, task queue payments-nexus" or "External URL https://…", split into parts.
  const rows = nexusEndpoints.map((item) => {
    const worker = /^Namespace (\S+), task queue (\S+)$/.exec(item.target);
    const external = /^External URL (\S+)$/.exec(item.target);
    return { ...item, id: item.name, kind: worker ? 'Worker' : 'External', namespace: worker?.[1] ?? '', taskQueue: worker?.[2] ?? '', url: external?.[1] ?? '' };
  });
  const requested = deepLink.parameters.review;
  let reviewing = $state<string | null>(rows.some((row) => row.name === requested) ? (requested ?? null) : null);
</script>

<PageHeader headingLevel={1} title="Nexus endpoints" description="Where a Nexus call to each endpoint is routed. Examples.">
  {#snippet actions()}{#if prototype.example !== 'empty'}<Button variant="primary" size="sm" label="New endpoint" />{/if}{/snippet}
</PageHeader>

<StateGate
  noun="Nexus endpoints"
  shape={{ kind: 'table', labels: ['Endpoint', 'Handled by', 'Routes to', 'Version', 'Actions'], rows: rows.length, row: [72, 184] }}
  empty={{ title: 'No Nexus endpoints yet', description: 'An endpoint routes Nexus calls to a worker or to an external service.', icon: '<path d="M5 12h14M13 6l6 6-6 6" />', actions: [{ label: 'New endpoint' }] }}
>
<FitTable
  caption="Nexus endpoints"
  columns={[
    { key: 'name', label: 'Endpoint', rowHeader: true, custom: true },
    { key: 'kind', label: 'Handled by', custom: true, optional: true },
    { key: 'target', label: 'Routes to', custom: true },
    { key: 'version', label: 'Version', custom: true, optional: true },
    { key: 'actions', label: 'Actions', custom: true },
  ]}
  {rows}
  reviewId={reviewing}
  linkedId={deepLink.parameters.endpoint}
>
  {#snippet cell({ row, key, value })}
    {#if key === 'name'}
      <span class="stack"><code class="name">{String(value)}</code><Text variant="caption" as="span">{row.description}</Text></span>
    {:else if key === 'kind'}
      <Badge size="sm" variant={value === 'Worker' ? 'info' : 'accent'}>{value === 'Worker' ? 'A worker' : 'An external service'}</Badge>
    {:else if key === 'target'}
      {#if row.kind === 'Worker'}
        <span class="pairs">
          <span class="pair"><span class="muted">Namespace</span><Link href={namespaceHref(String(row.namespace))}><code>{row.namespace}</code></Link></span>
          <span class="pair"><span class="muted">Task queue</span><Link href={taskQueueHref(String(row.taskQueue))}><code>{row.taskQueue}</code></Link></span>
        </span>
      {:else}
        <Address value={String(row.url)} label="Copy endpoint URL" slashOnly />
      {/if}
    {:else if key === 'actions'}
      <ReviewOpener label="Review delete" ariaLabel={`Review delete of ${row.name}`} active={reviewing === row.name} onclick={() => (reviewing = String(row.name))} />
    {:else if key === 'version'}
      <Badge size="sm" monospace>v{String(value)}</Badge>
    {/if}
  {/snippet}
</FitTable>
{#if reviewing}
  {#key reviewing}
    <PlanReview prepare={(generation) => samplePlan('nexus-endpoint.delete', reviewing ?? '', { generation })} onclose={() => (reviewing = null)} />
  {/key}
{/if}
</StateGate>

<style>
  .stack { display: grid; gap: var(--cinder-space-1); }
  .name, code { font-family: var(--cinder-font-mono); }
  .name { font-weight: 400; white-space: nowrap; font-size: 0.95em; }
  /* An identifier keeps to one line where there is room, and wraps inside itself where there is not, never clipped. */
  .pairs code { white-space: nowrap; font-size: 0.95em; }
  /* Every pair is a label over its identifier, at every width, so the pairs wrap the same way. */
  .pairs { display: grid; gap: var(--cinder-space-1); }
  .pair { display: grid; gap: 0; justify-items: start; }
  .muted { color: var(--cinder-text-muted); font-size: 0.9em; }
</style>

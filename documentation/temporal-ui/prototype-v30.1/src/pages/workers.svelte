<script lang="ts">
  import StateGate from '../components/state-gate.svelte';
  import FitTable from '../components/fit-table.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { Badge, Breadcrumbs, DescriptionList, Link, Meter, PageHeader, Text } from '@lostgradient/cinder';
  import { buildHref, href, taskQueueHref } from '../links';
  import { workers } from '../sample';
  import { baseTime, percent, slotsByWorker } from '../sample-capacity';
  import { deepLink, prototype } from '../state.svelte';

  const two = (value: number) => String(value).padStart(2, '0');
  const utcClock = (milliseconds: number) => {
    const date = new Date(milliseconds);
    return `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())} UTC`;
  };
  type Slots = { used: number; available: number };
  const reported = (key: string) => {
    const facts = slotsByWorker[key];
    const stopped = workers.find((item) => item.key === key)?.statusTone === 'danger';
    return facts && !stopped ? facts : undefined;
  };
  const rows = [...workers]
    .sort((a, b) => (a.statusTone === 'danger' ? -1 : 0) - (b.statusTone === 'danger' ? -1 : 0))
    .map((worker) => ({ ...worker, id: worker.key, keyHref: href('workers', { worker: worker.key }), queues: worker.taskQueues.split(', '), facts: reported(worker.key) }));
  const detail = $derived(workers.find((item) => item.key === deepLink.parameters.worker));
  const facts = $derived(detail ? reported(detail.key) : undefined);
  const heartbeatAt = (key: string) => utcClock(baseTime - (slotsByWorker[key]?.heartbeatSecondsAgo ?? 0) * 1000);
  // A worker on the lab deployment has a version page; billing-7 belongs to billing, which has none here.
  const hasBuildPage = (identity: string) => identity === 'worker@lab';
</script>

{#snippet slotCell(slots: Slots | undefined, label: string)}
  {#if slots}
    <span class="slot">
      <Text variant="caption" as="span">{slots.used} of {slots.used + slots.available}</Text>
      <Meter size="sm" value={slots.used} max={Math.max(1, slots.used + slots.available)} verdict={slots.available === 0 ? { level: 'high', label: 'Full' } : undefined} ariaLabel={label} />
    </span>
  {:else}<span class="muted">Not reported</span>{/if}
{/snippet}

{#if !detail}
  <PageHeader headingLevel={1} title="Workers">
    {#snippet description()}From the worker registry, unhealthy first. For a whole queue, open <Link href={taskQueueHref('orders')}><code>orders</code></Link> and diagnose it.{/snippet}
  </PageHeader>

  <StateGate
    noun="workers"
    shape={{ kind: 'table', labels: ['Worker', 'Status', 'Build', 'Polls', 'Workflow slots', 'Activity slots', 'CPU and memory'], rows: rows.length, row: [90, 376], touch: true, touchRow: 105 }}
    empty={{ title: 'No workers registered', description: 'A worker appears here once it starts polling this namespace.', icon: '<circle cx="12" cy="8" r="3" /><path d="M5 20a7 7 0 0 1 14 0" />' }}
  >
    <FitTable touchLinks
      caption="Workers"
      columns={[
        { key: 'key', label: 'Worker', rowHeader: true, custom: true },
        { key: 'status', label: 'Status', custom: true },
        { key: 'build', label: 'Build', custom: true },
        { key: 'queues', label: 'Polls', custom: true },
        { key: 'workflow', label: 'Workflow slots', custom: true },
        { key: 'activity', label: 'Activity slots', custom: true },
        { key: 'resources', label: 'CPU and memory', custom: true },
      ]}
      {rows}
      linkedId={undefined}
    >
      {#snippet cell({ row, key, value })}
        {@const slots = row.facts as { workflow: Slots; activity: Slots; cpu: number; memory: number } | undefined}
        {#if key === 'key'}
          <span class="stack"><Link href={String(row.keyHref)}><code>{String(row.key)}</code></Link><span class="muted">{row.identity}</span></span>
        {:else if key === 'status'}
          <span class="stack"><StatusBadge word={String(row.status)} tone={row.status === 'Running' ? 'success' : undefined} /><span class="muted">Last heartbeat {row.heartbeat}</span></span>
        {:else if key === 'build'}
          {#if hasBuildPage(String(row.identity))}<Link href={buildHref(String(row.build))}><Badge size="sm" monospace>{String(row.build)}</Badge></Link>{:else}<Badge size="sm" monospace>{String(row.build)}</Badge>{/if}
        {:else if key === 'queues'}
          <span class="queues">{#each row.queues as string[] as queue (queue)}<Link href={taskQueueHref(queue)}><code>{queue}</code></Link>{/each}</span>
        {:else if key === 'workflow'}
          {@render slotCell(slots?.workflow, `Workflow slots in use on ${row.key}`)}
        {:else if key === 'activity'}
          {#if slots}{@render slotCell(slots.activity, `Activity slots in use on ${row.key}`)}{:else}<span class="muted" aria-label="Not reported">—</span>{/if}
        {:else if key === 'resources'}
          {#if slots}<span class="stack"><span>CPU {percent(slots.cpu)}</span><span class="muted">Memory {percent(slots.memory)}</span></span>{:else}<span class="muted" aria-label="Not reported">—</span>{/if}
        {/if}
      {/snippet}
    </FitTable>
    {#if prototype.example === 'loaded'}<Text variant="caption" as="p">Slots, CPU and memory are from each worker's last heartbeat, not the whole fleet.</Text>{/if}
  </StateGate>
{:else}
  <PageHeader headingLevel={1}>
    {#snippet breadcrumbs()}<Breadcrumbs items={[{ label: 'Workers', href: href('workers') }, { label: detail.key }]} />{/snippet}
    {#snippet title()}<code>{detail.key}</code>{/snippet}
    {#snippet description()}Identity <code>{detail.identity}</code>{/snippet}
    {#snippet status()}<StatusBadge word={detail.status} tone={detail.status === 'Running' ? 'success' : undefined} />{/snippet}
  </PageHeader>

  <StateGate noun={`worker ${detail.key}`} shape={{ kind: 'blocks', spaced: true, blocks: [{ height: [251, 532, 532], lines: 4, as: 'card' }] }} empty={{ title: 'No worker by this key', description: 'The registry does not list it.' }}>
  <div class="detail">
    <div class="content">
      {#if facts}
        <section class="capacity" aria-labelledby="capacity-title">
          <Text variant="h4" as="h2" id="capacity-title">Capacity at its last heartbeat</Text>
          <div class="meters">
            {#each [{ name: 'Workflow slots', slots: facts.workflow }, { name: 'Activity slots', slots: facts.activity }] as item (item.name)}
              <div class="meter">
                <span class="name">{item.name}</span>
                <Meter value={item.slots.used} max={Math.max(1, item.slots.used + item.slots.available)} verdict={item.slots.available === 0 ? { level: 'high', label: 'Every slot is in use' } : undefined} ariaLabel={`${item.name} in use`} />
                <Text variant="caption" as="span">{item.slots.used} in use, {item.slots.available} available</Text>
              </div>
            {/each}
            {#each [{ name: 'CPU', value: facts.cpu }, { name: 'Memory', value: facts.memory }] as item (item.name)}
              <div class="meter">
                <span class="name">{item.name}</span>
                <Meter value={item.value * 100} verdict={item.value >= 0.9 ? { level: 'high', label: 'Near the limit' } : undefined} ariaLabel={`${item.name} utilization`} />
                <Text variant="caption" as="span">{percent(item.value)}</Text>
              </div>
            {/each}
          </div>
          <Text variant="caption" as="p">From this worker's heartbeat at {heartbeatAt(detail.key)}, not the whole fleet.</Text>
        </section>
      {:else}
        <Text as="p">Its heartbeat stopped {detail.heartbeat}, so it reports no slots, CPU or memory. That is not the same as none free.</Text>
      {/if}
    </div>
    <aside class="rail" aria-label="Worker details">
      <DescriptionList
        stack
        items={[
          { term: 'Last heartbeat', definition: facts ? `${detail.heartbeat}, at ${heartbeatAt(detail.key)}` : detail.heartbeat },
          { term: 'Build', definition: { type: 'code', value: detail.build }, ...(hasBuildPage(detail.identity) ? { href: buildHref(detail.build) } : {}) },
        ]}
      />
      <div class="polls">
        <Text variant="h4" as="h2">Polls</Text>
        <span class="queues">{#each detail.taskQueues.split(', ') as queue (queue)}<Link href={taskQueueHref(queue)}><code>{queue}</code></Link>{/each}</span>
      </div>
    </aside>
  </div>
  </StateGate>
{/if}

<style>
  .stack { display: grid; gap: var(--cinder-space-1); }
  .queues { display: grid; gap: var(--cinder-space-1); }
  .slot { display: grid; gap: var(--cinder-space-1); min-inline-size: 5rem; }
  code { font-family: var(--cinder-font-mono); }
  .muted { color: var(--cinder-text-muted); font-size: 0.9em; }
  .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 18rem); gap: var(--cinder-space-7); align-items: start; }
  .content { display: grid; gap: var(--cinder-space-5); min-inline-size: 0; }
  .capacity { display: grid; gap: var(--cinder-space-4); }
  .polls { display: grid; gap: var(--cinder-space-2); padding-block-start: var(--cinder-space-4); }
  .meters { display: grid; grid-template-columns: repeat(auto-fit, minmax(14rem, 1fr)); gap: var(--cinder-space-5); max-inline-size: 44rem; }
  .meter { display: grid; gap: var(--cinder-space-1); }
  .name { font-weight: 600; }
  @media (pointer: coarse) { .stack > :global(a), .queues :global(a) { display: inline-flex; align-items: center; min-block-size: 44px; } }
  @media (max-width: 1100px) { .detail { grid-template-columns: minmax(0, 1fr); } }
</style>

<script lang="ts">
  import StateGate from '../components/state-gate.svelte';
  import FitTable from '../components/fit-table.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { Badge, Link, PageHeader, Text } from '@lostgradient/cinder';
  import { buildHref, taskQueueHref } from '../links';
  import { workers } from '../sample';
  import { clock, baseTime, percent, slotsByWorker } from '../sample-capacity';
  import { deepLink } from '../state.svelte';

  const rows = [...workers]
    .sort((a, b) => (a.statusTone === 'danger' ? -1 : 0) - (b.statusTone === 'danger' ? -1 : 0))
    .map((worker) => ({ ...worker, id: worker.key, queues: worker.taskQueues.split(', '), slots: slotsOf(worker.key) }));
  // The heartbeat's slot counts for each task type. A worker whose heartbeat stopped reports none, and
  // "not reported" is not "zero slots".
  function slotsOf(key: string, stopped = workers.find((item) => item.key === key)?.statusTone === 'danger') {
    const facts = slotsByWorker[key];
    if (!facts || stopped) return { workflow: 'Not reported', activity: 'Not reported', at: facts ? clock(baseTime - facts.heartbeatSecondsAgo * 1000) : 'Not reported', resources: 'Not reported' };
    const text = (slots: { used: number; available: number }) => `${slots.used} in use, ${slots.available} available`;
    return { workflow: text(facts.workflow), activity: text(facts.activity), at: clock(baseTime - facts.heartbeatSecondsAgo * 1000), resources: `CPU ${percent(facts.cpu)}, memory ${percent(facts.memory)}` };
  }
</script>

<PageHeader headingLevel={1} title="Workers" description="From the worker registry, unhealthy first. Examples." />
<Text variant="caption" as="p">Slots, CPU and memory come from each worker's last heartbeat, at the clock time shown under it, for one worker. They are not the whole fleet's capacity. A worker that has stopped sending heartbeats reports none, which is not the same as zero free slots. To see a whole queue, open <Link href={taskQueueHref('orders')}><code>orders</code></Link> and diagnose it.</Text>

<StateGate
  noun="workers"
  shape={{ kind: 'table', labels: ['Worker', 'Status', 'Build', 'Polls', 'Last heartbeat', 'Slots'], rows: rows.length, row: [114, 251] }}
  empty={{ title: 'No workers registered', description: 'A worker appears here once it starts polling this namespace.', icon: '<circle cx="12" cy="8" r="3" /><path d="M5 20a7 7 0 0 1 14 0" />' }}
>
<FitTable
  caption="Workers"
  columns={[
    { key: 'key', label: 'Worker', rowHeader: true, custom: true },
    { key: 'status', label: 'Status', custom: true },
    { key: 'build', label: 'Build', custom: true },
    { key: 'queues', label: 'Polls', custom: true },
    { key: 'heartbeat', label: 'Last heartbeat', custom: true },
    { key: 'slots', label: 'Slots', custom: true },
  ]}
  {rows}
  linkedId={deepLink.parameters.worker}
>
  {#snippet cell({ row, key, value })}
    {#if key === 'key'}
      <span class="stack"><code>{String(value)}</code><span class="muted">{row.identity}</span></span>
    {:else if key === 'status'}
      <StatusBadge word={String(value)} />
    {:else if key === 'build'}
      <!-- The lab workers belong to the orders deployment; billing-7 belongs to billing, which has no page. -->
      {#if String(row.identity) === 'worker@lab'}<Link href={buildHref(String(value))}><Badge size="sm" monospace>{String(value)}</Badge></Link>{:else}<Badge size="sm" monospace>{String(value)}</Badge>{/if}
    {:else if key === 'heartbeat'}
      <span class="stack"><span>{String(value)}</span><span class="muted">{(row.slots as { at: string }).at}</span></span>
    {:else if key === 'slots'}
      {@const slots = value as { workflow: string; activity: string; resources: string }}
      <span class="stack">
        <span>Workflow: {slots.workflow}</span>
        <span>Activity: {slots.activity}</span>
        <span class="muted">{slots.resources}</span>
      </span>
    {:else if key === 'queues'}
      <span class="inline">{#each value as string[] as queue (queue)}<Link href={taskQueueHref(queue)}><code>{queue}</code></Link>{/each}</span>
    {/if}
  {/snippet}
</FitTable>
</StateGate>

<style>
  .stack { display: grid; gap: var(--cinder-space-1); }
  .inline { display: inline-flex; flex-wrap: wrap; gap: var(--cinder-space-3); }
  code { font-family: var(--cinder-font-mono); }
  .muted { color: var(--cinder-text-muted); font-size: 0.9em; }
</style>

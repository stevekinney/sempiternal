<script lang="ts">
  // The list a task queue is reached from. A server cannot list every queue, so this one is what the worker registry
  // and recent runs name, one row for each task type; the page says so once, under the heading.
  import FitTable from '../components/fit-table.svelte';
  import StateGate from '../components/state-gate.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { PageHeader, Text } from '@lostgradient/cinder';
  import { taskQueueHref } from '../links';
  import { queueStats, statusTone } from '../sample-queues';
  import { prototype } from '../state.svelte';

  const order = { Stuck: 0, Backlog: 1, 'No backlog': 2 } as const;
  const absent = 'Not reported';
  const rows = [...queueStats]
    .sort((a, b) => order[a.status] - order[b.status])
    .map((item) => ({
      id: `${item.queue}-${item.taskType}`,
      name: item.queue,
      nameHref: taskQueueHref(item.queue, { taskType: item.taskType }),
      type: item.taskType === 'activity' ? 'Activity' : 'Workflow',
      status: item.status,
      backlog: item.backlog === undefined ? absent : item.backlog === 0 ? 'None' : `${item.backlog.toLocaleString('en-US')} waiting`,
      oldest: item.oldest ?? (item.backlog === 0 ? 'None waiting' : absent),
      pollers: item.pollers === 0 ? 'None' : `${item.pollers} ${item.pollers === 1 ? 'worker' : 'workers'}`,
    }));
</script>

<PageHeader headingLevel={1} title="Task queues" description="Queues that workers or recent runs name, stuck first. A server cannot list every queue." />

<StateGate
  noun="task queues"
  shape={{ kind: 'table', labels: ['Task queue', 'Type', 'Status', 'Backlog', 'Oldest task', 'Polled by'], rows: rows.length, row: [47, 197], touch: true, touchRow: 71 }}
  empty={{ title: 'No task queues yet', description: 'A queue appears once a worker polls it or a run names it.', icon: '<path d="M4 6h16M4 12h16M4 18h16" />' }}
>
  <FitTable touchLinks
    caption="Task queues"
    columns={[
      { key: 'name', label: 'Task queue', rowHeader: true, monospace: true },
      { key: 'type', label: 'Type' },
      { key: 'status', label: 'Status', custom: true },
      { key: 'backlog', label: 'Backlog', custom: true },
      { key: 'oldest', label: 'Oldest task', custom: true },
      { key: 'pollers', label: 'Polled by' },
    ]}
    {rows}
  >
    {#snippet cell({ row, key, value })}{#if key === 'status'}<StatusBadge word={String(value)} tone={statusTone[row.status as keyof typeof statusTone]} />{:else if String(value) === absent}<span class="muted">{absent}</span>{:else}{String(value)}{/if}{/snippet}
  </FitTable>
  {#if prototype.example === 'loaded'}<Text variant="caption" as="p">Backlog is approximate, as the server reports it.</Text>{/if}
</StateGate>

<style>
  .muted { color: var(--cinder-text-muted); }
</style>

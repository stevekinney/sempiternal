<script lang="ts">
  // The list a task queue is reached from. A server cannot list every queue, so this one is what the
  // worker registry and recent runs name; the page says so once.
  import FitTable from '../components/fit-table.svelte';
  import StateGate from '../components/state-gate.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { PageHeader, Text } from '@lostgradient/cinder';
  import { taskQueueHref } from '../links';

  const rows = [
    { id: 'billing', name: 'billing', nameHref: taskQueueHref('billing'), kind: 'Workflow', status: 'Stuck', backlog: '1,240 waiting', pollers: 'None' },
    { id: 'orders', name: 'orders', nameHref: taskQueueHref('orders'), kind: 'Workflow', status: 'Healthy', backlog: 'None', pollers: '2 workers' },
    { id: 'lab', name: 'lab', nameHref: taskQueueHref('lab'), kind: 'Workflow', status: 'Healthy', backlog: 'None', pollers: '1 worker' },
  ];
</script>

<PageHeader headingLevel={1} title="Task queues" description="Queues that workers or recent runs name, stuck first. Examples." />

<StateGate
  noun="task queues"
  shape={{ kind: 'table', labels: ['Task queue', 'Kind', 'Status', 'Backlog', 'Polled by'], rows: rows.length, row: [37, 140] }}
  empty={{ title: 'No task queues yet', description: 'A queue appears once a worker polls it or a run names it.', icon: '<path d="M4 6h16M4 12h16M4 18h16" />' }}
>
  <FitTable
    caption="Task queues"
    columns={[
      { key: 'name', label: 'Task queue', rowHeader: true, monospace: true },
      { key: 'kind', label: 'Kind' },
      { key: 'status', label: 'Status', custom: true },
      { key: 'backlog', label: 'Backlog' },
      { key: 'pollers', label: 'Polled by' },
    ]}
    {rows}
  >
    {#snippet cell({ value })}<StatusBadge word={String(value)} />{/snippet}
  </FitTable>
</StateGate>
<Text variant="caption" as="p">Backlog is approximate, as the server reports it.</Text>

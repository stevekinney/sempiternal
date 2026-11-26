<script lang="ts">
  // A run a link names but whose history the prototype did not capture. When Visibility knows the
  // run, the page shows what Visibility says; otherwise it shows only the identifiers the link
  // carried, as an example. It never shows another run's history in its place.
  import { DescriptionList, EmptyState, Link } from '@lostgradient/cinder';
  import RunHeader from './run-header.svelte';
  import StatusBadge from './status-badge.svelte';
  import { chainWorkflowId, executionsHref, href, workflowHref } from '../links';
  import { duration, executions, shortRun } from '../sample';
  import { deepLink } from '../state.svelte';

  let { tab }: { tab: string } = $props();

  const parameters = deepLink.parameters;
  const known = executions.find((item) => item.historyId === parameters.run);
  const workflowId = known?.workflowId ?? parameters.workflow ?? '';
  const runId = known?.runId ?? parameters.runid ?? '';
  // Not `status`: the header's `status` snippet would shadow it in the markup.
  const runStatus = known?.status ?? '';
  // The tabs that read a run's history are left out, since there is no history to read: this run offers Now alone, and the header draws no strip for one tab.
  const tabs = [{ id: 'run-now', label: 'Now' }];
  const facts = [
    { term: 'Workflow ID', definition: { type: 'code' as const, value: workflowId }, href: workflowHref(workflowId) },
    ...(runId ? [{ term: 'Run', definition: { type: 'identifier' as const, value: runId } }] : []),
    ...(known
      ? [
          { term: 'Workflow type', definition: { type: 'code' as const, value: known.workflowType }, href: executionsHref(`WorkflowType = '${known.workflowType}'`) },
          { term: 'Status', definition: statusDefinition },
          { term: 'Started', definition: { type: 'timestamp' as const, value: known.startedAt } },
          { term: 'Duration', definition: duration(known.durationMs) },
          { term: 'Events', definition: String(known.events) },
        ]
      : []),
  ];
</script>

{#snippet statusDefinition()}<StatusBadge word={runStatus} />{/snippet}

<div class="frame">
<RunHeader
  title={known?.title ?? workflowId}
  crumbs={[
    { label: 'default', href: '#attention' },
    { label: 'Executions', href: href('executions') },
    { label: workflowId, href: workflowHref(workflowId) },
    { label: runId ? `Run ${shortRun(runId)}` : 'Run' },
  ]}
  statusWord={runStatus || undefined}
  tabs={tabs.map((item) => ({ ...item, href: item.id === tab ? href(item.id, parameters) : undefined }))}
  current={tab}
/>

<div class="detail">
  <div class="run-empty">
  <EmptyState
    title={known ? 'This run’s history was not captured' : 'An example run'}
    description={known
      ? 'Visibility knows this run, so its summary is here. The prototype captured full histories for six runs; on a real server every run opens its history, live or closed, the same way they do. The tabs that read that history are left out here.'
      : 'The page that linked here names this run as an example. The prototype has no record of it, so it shows only the identifiers the link carried.'}
    kind="not-found"
  >
    {#snippet action()}
      {#if workflowId === chainWorkflowId}
        <Link href={href('workflow-chain')}>See every run in this chain</Link>
      {:else if workflowId}
        <Link href={executionsHref(`WorkflowId = '${workflowId}'`)}>See every run of this workflow</Link>
      {/if}
    {/snippet}
  </EmptyState>
  </div>
  <aside class="rail" aria-label="Run details"><DescriptionList items={facts} stack /></aside>
</div>
</div>

<style>
  .frame { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 15rem); gap: var(--cinder-space-7); align-items: start; }
  @media (max-width: 1100px) { .detail { grid-template-columns: minmax(0, 1fr); } }
</style>

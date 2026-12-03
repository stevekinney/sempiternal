<script lang="ts">
  import { Button, Callout, GroupedList, GroupedListItem, Link, PageHeader, Section, Spotlight, StatusDot, Text, Toggle } from '@lostgradient/cinder';
  import StateGate from '../components/state-gate.svelte';
  import FitTable from '../components/fit-table.svelte';
  import { enrichmentCell } from '../components/saved-views-bar.svelte';
  import { enrichRow, enrichmentMaximum, type Enriched } from '../sample-operator';
  import { runHref } from '../links';
  import StatusText from '../components/status-text.svelte';
  import { executionsHref, href, taskQueueHref } from '../links';
  import { executions, namespaces } from '../sample';
  import { deepLink, prototype } from '../state.svelte';
  import { builtInViews, hostViews, savedViews, windowText } from '../sample-observations';

  // The captured runs all live in default, so another namespace shows the calm state.
  const namespace = deepLink.parameters.namespace ?? 'default';
  const description = namespaces.find((item) => item.name === namespace)?.description ?? 'Example namespace';

  let viewsConfigured = $state(hostViews.configured);
  $effect(() => {
    hostViews.configured = viewsConfigured;
  });
  // The first row's view, run with exact-Run details. A preview of the first rows only; Executions shows the whole page.
  let enrich = $state(deepLink.parameters.enrich === 'on');
  const failedRuns = executions.filter((item) => item.status === 'Failed').slice(0, 6);
  const detailRows = $derived(failedRuns.map((item, index) => ({ id: item.historyId, workflowId: item.workflowId, workflowIdHref: runHref({ workflowId: item.workflowId, runId: item.runId }), type: item.workflowType, details: enrichRow(index, item) })));
  const failed = executions.filter((item) => item.status === 'Failed').length;
  const rows = $derived([
    { href: viewsConfigured ? href('executions', { view: 'recent-failures' }) : executionsHref("ExecutionStatus = 'Failed'"), title: `${failed} runs [[Failed]] in the last day`, status: 'danger' as const, statusLabel: 'Up from 2 the day before', trailing: 'Visibility, 2 min' },
    { href: taskQueueHref('billing'), title: 'Task queue billing has a backlog and no pollers', status: 'danger' as const, statusLabel: '1,240 waiting', trailing: 'Now' },
    { href: href('schedules', { schedule: 'nightly-reconcile' }), title: 'Schedule nightly-reconcile: its last 2 runs [[Failed]]', status: 'warning' as const, statusLabel: 'Failing', trailing: '2:00 AM' },
    { href: '#deployments', title: 'Deployment orders is ramping 2026.11.20 to 25%', status: 'info' as const, statusLabel: 'Waiting on you to promote', trailing: '40 min' },
    { href: href('batches', { batch: 'terminate-stuck-approvals' }), title: 'Batch terminate-stuck-approvals is [[Running]]', status: 'pending' as const, statusLabel: '40 of 60', trailing: '6 min' },
  ]);
</script>

<PageHeader headingLevel={1} title={namespace} description={namespace === 'default' ? 'Local development server' : description}>
  {#snippet actions()}<Button variant="secondary" size="sm" href={href('project-status')} label="Project status" />{/snippet}
</PageHeader>

<StateGate
  noun="what needs you"
  shape={{ kind: 'blocks', spaced: true, blocks: [{ height: [84, 105], lines: 2, as: 'card' }, { height: [333, 406], lines: 5, as: 'grouped' }, { height: [259, 375], lines: 3, as: 'card' }] }}
  forceEmpty={namespace !== 'default'}
  empty={{ kind: 'done', title: `Nothing needs you in ${namespace}`, description: 'No failed runs, stuck task queues, or rollouts and batches waiting on you.', actions: [{ label: 'See every execution', href: href('executions'), variant: 'secondary' }] }}
>
<Spotlight value="5 things need you" status="warning" statusLabel="Attention">
  {#snippet caveat()}Counts come from Visibility, which can lag the server by a few seconds{/snippet}
</Spotlight>

<GroupedList header="Needs you">
  {#each rows as row (row.title)}
    <GroupedListItem href={row.href} titleLines={2}>
      {#snippet title()}<StatusText text={row.title} />{/snippet}
      {#snippet subtitle()}<StatusDot status={row.status} label={row.statusLabel} labelVisible size="sm" />{/snippet}
      {#snippet trailing()}{row.trailing}{/snippet}
    </GroupedListItem>
  {/each}
</GroupedList>

<Section title="Views behind these" level={2} description="Each is a saved Visibility query. Open one to run it in Executions.">
  {#if viewsConfigured}
    <GroupedList>
      {#each [...builtInViews, ...savedViews] as view (view.name)}
        <GroupedListItem href={href('executions', { view: view.name })} titleLines={2}>
          {#snippet title()}<code>{view.name}</code>{/snippet}
          {#snippet subtitle()}{view.builtIn ? 'Built in, read-only' : 'Saved here'}, {windowText(view.sinceSeconds)}{#if view.name === 'recent-failures'}, the first row above{:else if view.name === 'task-issues'}, open runs the server reports a task problem for, an example count of 2{/if}{/snippet}
        </GroupedListItem>
      {/each}
    </GroupedList>
    <div class="enrich">
      <Toggle id="view-enrichment" label="Look closer at the runs behind recent-failures" bind:checked={enrich} />
      {#if enrich}
        <FitTable
          caption="First runs of the view recent-failures, with exact-Run details"
          columns={[
            { key: 'workflowId', label: 'Workflow ID', rowHeader: true, monospace: true },
            { key: 'type', label: 'Type' },
            { key: 'details', label: 'Exact-Run details', custom: true },
          ]}
          rows={detailRows}
        >
          {#snippet cell({ row, key })}{#if key === 'details'}{@render enrichmentCell(row.details as Enriched)}{/if}{/snippet}
        </FitTable>
        <Text variant="caption" as="p">The view run describes up to {enrichmentMaximum} rows of its page, one exact Run at a time, so a row can be not authorized or not found on its own and stays a row of the view. This shows the first {detailRows.length}. The page and its continuation are the same without details.</Text>
      {:else}
        <Text variant="caption" as="p">Running the view with details also describes the first {enrichmentMaximum} rows of its page, each as its own exact-Run read.</Text>
      {/if}
    </div>
  {:else}
    <Callout variant="neutral" title="Saved views are not configured here">
      Start the CLI and MCP with <code>--views-directory PATH</code> to list, save and run views. Until then, each row above links to the plain query behind it.
    </Callout>
  {/if}
  <Toggle id="views-configured-attention" label="Example: the host has a views directory" bind:checked={viewsConfigured} />
</Section>
</StateGate>

<style>
  .enrich { display: grid; gap: var(--cinder-space-3); }
  code { font-family: var(--cinder-font-mono); }
</style>

<script lang="ts">
  import StatusBadge from '../components/status-badge.svelte';
  import StateGate from '../components/state-gate.svelte';
  import { Button, Callout, DataTable, DockedActionBar, FilterBar, Link, LoadMore, PageHeader, Text } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import SavedViewsBar, { enrichmentCell } from '../components/saved-views-bar.svelte';
  import { enrichRow, enrichmentMaximum, type Enriched } from '../sample-operator';
  import StartWorkflowDialog from '../components/start-workflow-dialog.svelte';
  import TypedFilter from '../components/typed-filter.svelte';
  import { attributeTypes, builtInViews, savedViews, type ViewSample } from '../sample-observations';
  import { chainWorkflowId, executionsHref, href, runHref, workflowHref } from '../links';
  import { duration, executions, scheduleActions, shortRun } from '../sample';
  import { deepLink, prototype } from '../state.svelte';

  let segmentValue = $state('workflows');
  // The query lives in shared state so the deployments page can link to the runs pinned to a version.
  const searchQuery = $derived(prototype.executionsQuery);
  let shownCount = $state(25);
  let selected = $state<string[]>([]);
  let activeView = $state('');
  // The view run can describe the first rows of each page, one exact Run at a time. Only a view can ask for it.
  let enrich = $state(deepLink.parameters.enrich === 'on');
  let startOpen = $state(false);
  let started = $state('');
  // A saved view is run by putting its query in the filter; the window is kept in the caption beside it.
  function setQuery(query: string) {
    prototype.executionsQuery = query;
    shownCount = 25;
    // The query is part of the address, so a filtered list is a link someone else can open.
    history.replaceState(null, '', query.trim() ? executionsHref(query) : href('executions'));
  }
  function runView(view: ViewSample | null) {
    if (view) setQuery(view.query);
  }
  // A link from Attention names the view behind it.
  $effect(() => {
    const name = deepLink.parameters.view;
    if (!name) return;
    untrack(() => {
      const found = [...builtInViews, ...savedViews].find((item) => item.name === name);
      if (found) {
        activeView = found.name;
        setQuery(found.query);
      }
    });
  });
  // Clauses on attributes this prototype cannot filter by still go into the query, but the rows stay as they are.
  const known = new Set(['executionstatus', 'workflowtype', 'workflowid', 'starttime', 'temporalworkerdeploymentversion', 'temporalscheduledbyid', 'temporalreportedproblems']);
  const unfiltered = $derived(
    attributeTypes.map((item) => item.name).filter((name) => !known.has(name.toLowerCase()) && new RegExp(`\\b${name}\\b`).test(searchQuery)),
  );

  // The captured runs ran without worker versioning, so a query on a version answers with example rows.
  const pinnedBuild = $derived(/TemporalWorkerDeploymentVersion\s*=\s*'orders:([^']+)'/i.exec(searchQuery)?.[1] ?? null);
  const pinnedExamples = $derived(
    pinnedBuild === '2026.11.06'
      ? Array.from({ length: 14 }, (_, index) => ({
          historyId: `pinned-${index}`,
          workflowId: `order-${48120 + index * 37}`,
          runId: `0f3c${String(index).padStart(2, '0')}a9e1b7${String(index * 7).padStart(2, '0')}`,
          workflowType: 'order',
          status: 'Running',
          durationMs: (6 + index * 1.5) * 86_400_000,
          startedAt: '',
          events: 0,
          title: '',
          group: '',
        }))
      : [],
  );
  // A schedule's runs carry the schedule's ID. The captured runs have no schedule, so these are examples.
  const scheduledBy = $derived(/TemporalScheduledById\s*=\s*'([^']+)'/i.exec(searchQuery)?.[1] ?? null);
  const scheduledExamples = $derived(
    scheduledBy === 'nightly-reconcile'
      ? scheduleActions.map((action) => ({ historyId: action.id, workflowId: action.workflowId, runId: '', workflowType: 'reconcile', status: action.result, durationMs: 0, startedAt: action.at, events: 0, title: '', group: '' }))
      : [],
  );
  const matching = $derived.by(() => {
    if (pinnedBuild) return pinnedExamples;
    if (scheduledBy) return scheduledExamples;
    const query = searchQuery.trim();
    const status = /ExecutionStatus\s*=\s*'([^']+)'/i.exec(query)?.[1]?.toLowerCase();
    const type = /WorkflowType\s*=\s*'([^']+)'/i.exec(query)?.[1];
    const id = /WorkflowId\s*=\s*'([^']+)'/i.exec(query)?.[1];
    const before = /StartTime\s*<\s*'([^']+)'/i.exec(query)?.[1];
    return executions.filter(
      (item) =>
        (!status || item.status.toLowerCase().replace(/ /g, '') === status.replace(/ /g, '')) &&
        (!type || item.workflowType === type) &&
        (!id || item.workflowId === id) &&
        (!before || item.startedAt < before),
    );
  });
  // Example rows name runs the prototype has no record of; they link to a page that says so.
  const example = $derived(Boolean(pinnedBuild || scheduledBy));
  const enriching = $derived(enrich && Boolean(activeView) && !example);
  const rows = $derived(
    matching.slice(0, shownCount).map((item, index) => ({
      details: enriching ? enrichRow(index, item) : ({ state: 'not-requested' } as Enriched),
      id: item.historyId,
      status: item.status,
      workflowId: item.workflowId,
      workflowHref: example ? '' : workflowHref(item.workflowId),
      run: item.runId ? shortRun(item.runId) : 'Example',
      runHref: example ? runHref({ workflowId: item.workflowId }) : runHref({ workflowId: item.workflowId, runId: item.runId }),
      type: item.workflowType,
      duration: duration(item.durationMs),
    })),
  );
  const detailCounts = $derived.by(() => {
    const counts = { observed: 0, forbidden: 0, missing: 0, other: 0, skipped: 0 };
    for (const row of rows) {
      const detail = row.details as Enriched;
      if (detail.state === 'observed') counts.observed += 1;
      else if (detail.state === 'not-requested') counts.skipped += 1;
      else if (detail.code === 'FORBIDDEN') counts.forbidden += 1;
      else if (detail.code === 'NOT_FOUND') counts.missing += 1;
      else counts.other += 1;
    }
    return counts;
  });
  const segments = [
    { value: 'workflows', label: 'Workflows', count: executions.length },
    { value: 'activities', label: 'Standalone activities', count: 0 },
    { value: 'nexus', label: 'Nexus operations', count: 0 },
  ];
  // A phone gets stacked cards; a wide screen keeps the plain table, whose columns size to their content.
  // Cinder's fit table shares the width evenly, which wraps a long Workflow ID and clips the selection checkbox.
  let fit = $state(false);
  $effect(() => {
    const media = matchMedia('(max-width: 699px)');
    const update = () => (fit = media.matches);
    update();
    media.addEventListener('change', update);
    return () => media.removeEventListener('change', update);
  });
</script>

<PageHeader headingLevel={1} title="Executions" description={`${matching.length} of ${executions.length} match`}>
  {#snippet actions()}{#if prototype.example !== 'empty'}<Button variant="primary" size="sm" label="Start workflow" onclick={() => (startOpen = true)} />{/if}{/snippet}
</PageHeader>

{#if started}
  <Callout variant="neutral" title="Start request sent" onDismiss={() => (started = '')}>
    {started}. The server accepts a start before the run exists, so its Run ID is not known yet. Example: nothing was started.
    <Link href={href('command-journal')}>See it in the command journal</Link>
  </Callout>
{/if}
<StartWorkflowDialog bind:open={startOpen} onstarted={(summary) => (started = summary)} />

<SavedViewsBar query={searchQuery} bind:active={activeView} onrun={runView} bind:enrich />

<FilterBar
  aria-label="Execution filters"
  {segments}
  segmentsLabel="Show"
  {segmentValue}
  {searchQuery}
  searchPlaceholder="Visibility query, such as WorkflowType = 'order'"
  onSegmentChange={(value: string) => (segmentValue = value)}
  onSearchChange={(query: string) => {
    activeView = '';
    setQuery(query);
  }}
/>

<TypedFilter onadd={(predicate) => { activeView = ''; setQuery(searchQuery.trim() ? `${searchQuery.trim()} AND ${predicate}` : predicate); }} />

{#if unfiltered.length && segmentValue === 'workflows'}
  <Text variant="caption">Example rows. The captured runs carry no {unfiltered.join(', ')}; on a real server this query filters by it.</Text>
{/if}

{#if scheduledBy && segmentValue === 'workflows'}
  <Text variant="caption">Example rows. The captured runs were not started by a schedule; on a real server this query lists every run {scheduledBy} started.</Text>
{/if}

{#if pinnedBuild && segmentValue === 'workflows'}
  <Text variant="caption">Example rows. The captured runs ran without worker versioning; on a versioned namespace this query lists the open runs still pinned to orders {pinnedBuild}. When it returns nothing, the version has drained.</Text>
{/if}

<StateGate
  noun="executions"
  shape={{ kind: 'table', labels: ['Workflow ID', 'Run', 'Type', 'Status', 'Duration'], rows: Math.min(rows.length, 12), row: [41, 167], footer: 40 }}
  empty={{ title: 'No executions yet', description: 'A workflow you start in this namespace appears here.', icon: '<path d="M5 12h14M13 6l6 6-6 6" />', actions: [{ label: 'Start workflow', onclick: () => (startOpen = true) }] }}
>
{#if segmentValue !== 'workflows'}
  <Text>Standalone {segmentValue === 'activities' ? 'activities' : 'Nexus operations'} are a separately enabled server feature. On this server none exist yet.</Text>
{:else}
  {#snippet cell(context: { row: Record<string, string>; column: { key: string }; value: unknown })}
    {#if context.column.key === 'workflowId'}
      <!-- The workflow: its chain when it continues as new, otherwise every run with this ID. -->
      {#if context.row.workflowHref && context.row.workflowId === chainWorkflowId}<Link href={context.row.workflowHref}>{String(context.value)}</Link>{:else}<Link href={context.row.runHref}>{String(context.value)}</Link>{/if}
    {:else if context.column.key === 'run'}
      <Link href={context.row.runHref}>{String(context.value)}</Link>
    {:else if context.column.key === 'type'}
      <Link href={executionsHref(`WorkflowType = '${String(context.value)}'`)}>{String(context.value)}</Link>
    {:else if context.column.key === 'details'}
      {@render enrichmentCell(context.value as Enriched)}
    {:else if context.column.key === 'status'}
      <StatusBadge word={String(context.value)} />
    {:else}
      {String(context.value)}
    {/if}
  {/snippet}
  <DataTable
    caption="Workflow executions"
    columns={[
      { key: 'workflowId', label: 'Workflow ID', rowHeader: true, monospace: true },
      { key: 'run', label: 'Run', monospace: true },
      { key: 'type', label: 'Type' },
      { key: 'status', label: 'Status' },
      { key: 'duration', label: 'Duration', align: 'end' },
      ...(enriching ? [{ key: 'details', label: 'Exact-Run details' }] : []),
    ]}
    {rows}
    {cell}
    selectable="multiple"
    bind:selectedRowIds={selected}
    {fit}
    stackBelow="640px"
  />
  {#if enriching}
    <Text variant="caption" as="p">
      Exact-Run details cover the first {enrichmentMaximum} rows of each page of 25: {detailCounts.observed} described, {detailCounts.forbidden} not authorized, {detailCounts.missing} not found{#if detailCounts.other}, {detailCounts.other} unavailable{/if}, {detailCounts.skipped} not requested.
      A row that is not authorized or not found is still a row of the view. The rows and the next-page cursor are the same as without details, and Load more reads the next page and describes its first {enrichmentMaximum}.
    </Text>
  {/if}
  <LoadMore hasMore={shownCount < matching.length} loadedCount={rows.length} totalCount={matching.length} countNoun="runs" onLoadMore={() => (shownCount += 25)} />
{/if}
</StateGate>

{#if selected.length}
  <DockedActionBar label={`${selected.length} selected`}>
    <Button variant="primary" size="sm" label={`Start a batch on ${selected.length}`} href={href('batches', { review: 'batch-start', from: 'executions', count: String(selected.length) })} />
    <Button variant="ghost" size="sm" label="Clear selection" onclick={() => (selected = [])} />
  </DockedActionBar>
{/if}

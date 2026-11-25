<script lang="ts">
  // Executions: the workflow runs of a namespace, searched with a Visibility query or through a
  // saved view. A row names its run, its type and its status. Rows can be selected to start a
  // batch on their workflow ids, and a workflow can be started from here. Archive search and
  // signal-with-start are not here, because the design draws no control for either.
  import {
    Button,
    Callout,
    DataTable,
    DockedActionBar,
    EmptyState,
    FilterBar,
    InlineLoading,
    Link,
    LoadMore,
    PageHeader,
    Text,
  } from '@lostgradient/cinder';
  import type {
    DataTableCellContext,
    DataTableColumn,
    DataTableRow,
  } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import {
    createWorkflowSearchResource,
    getTemporalTransport,
  } from 'temporal-svelte';
  import { referenceKey, type OperationError } from 'temporal-web';
  import StatusBadge from '../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import {
    batchSelectionHref,
    exceedsBatchLimit,
    maximumBatchSelection,
  } from '../../lib/batch-selection.js';
  import { createCommandOperation } from '../../resources/command-operation.svelte.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import { createGatedRead } from './resources/gated-read.svelte.js';
  import EnrichmentCell from './components/enrichment-cell.svelte';
  import ReadFailure from './components/read-failure.svelte';
  import SavedViewsBar from './components/saved-views-bar.svelte';
  import StartWorkflowDialog from './components/start-workflow-dialog.svelte';
  import TypedFilter from './components/typed-filter.svelte';
  import { countDetails, describeDetail } from './lib/enrichment.js';
  import {
    pinnedVersions,
    queryEquals,
    parseVersion,
    toRow,
    type ExecutionRow,
  } from './lib/execution-rows.js';
  import { attributeEntries } from './lib/query-clauses.js';
  import type { StartSummary } from './lib/start-form.js';
  import {
    createSearchNavigation,
    enrichParameter,
    queryParameter,
    readEnrich,
    readViewName,
    viewParameter,
  } from './lib/search-navigation.js';
  import {
    countStandaloneActivities,
    countStandaloneNexus,
    countWorkflows,
    searchAttributes,
  } from './operations.js';
  import { createSavedViews } from './resources/saved-views.svelte.js';
  import {
    createViewRun,
    enrichmentMaximum,
    pageSize,
  } from './resources/view-run.svelte.js';

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const navigation = createSearchNavigation(host);
  const namespace = $derived(scope().namespace ?? '');

  // The address owns what is being looked at: a query, or a saved view, with or without details.
  const urlQuery = $derived(host().search.get(queryParameter) ?? '');
  const requestedView = $derived(readViewName(host()));
  const enrich = $derived(readEnrich(host()));

  const views = createSavedViews({ transport, scope });
  /**
   * Where the rows come from. A view runs through `view.run` once the host has said it has views;
   * until it has, nothing is read for a view link, and a host that cannot run views reads the
   * query instead, so the page never shows a view's rows it did not run.
   */
  const source = $derived.by((): 'search' | 'view' | 'pending' => {
    if (requestedView === undefined) return 'search';
    if (views.notConfigured() || views.held()) return 'search';
    return views.ready() ? 'view' : 'pending';
  });

  const search = createWorkflowSearchResource({
    transport,
    readCriteria: navigation.readCriteria,
    commitCriteria: navigation.commitCriteria,
    pageSize,
  });
  const viewRun = createViewRun({
    transport,
    scope,
    name: () => (source === 'view' ? requestedView : undefined),
    enrich: () => enrich,
  });
  $effect(() => views.activate());
  $effect(() => {
    if (source === 'search') return search.activate();
  });
  $effect(() => viewRun.activate());
  $effect(() => () => search.dispose());

  // The query in the filter. It follows the address, or the view that is open, until it is typed in.
  let draft = $state('');
  const viewQuery = $derived(viewRun.view?.preset.criteria.query);
  $effect(() => {
    draft = source === 'view' ? (viewQuery ?? '') : urlQuery;
  });
  /** The query the rows were read with, which is the view's effective query for a view. */
  const effectiveQuery = $derived(
    source === 'view' ? viewRun.effectiveQuery : urlQuery,
  );

  const entries = $derived(
    source === 'view' ? viewRun.entries : (search.result?.data.entries ?? []),
  );
  const loaded = $derived(
    source === 'view'
      ? viewRun.first.result !== undefined
      : search.result !== undefined,
  );
  const readError = $derived<OperationError | undefined>(
    source === 'view' ? viewRun.first.initialError : search.initialError,
  );
  const refreshError = $derived<OperationError | undefined>(
    source === 'view' ? viewRun.first.refreshError : search.refreshError,
  );
  const paginationError = $derived<OperationError | undefined>(
    source === 'view' ? viewRun.paginationError : search.paginationError,
  );
  const cursor = $derived(
    source === 'view' ? viewRun.cursor : search.result?.data.cursor,
  );
  const reading = $derived(
    source === 'pending' || (!loaded && readError === undefined),
  );

  // Counts come from Visibility, which can lag the server by a few seconds.
  const matching = createGatedRead({
    operation: countWorkflows,
    transport,
    scope,
    readInput: () => ({
      criteria: { namespace, query: effectiveQuery ?? '' },
    }),
    enabled: () => source !== 'pending' && effectiveQuery !== undefined,
  });
  const everything = createGatedRead({
    operation: countWorkflows,
    transport,
    scope,
    readInput: () => ({ criteria: { namespace, query: '' } }),
    enabled: () => (effectiveQuery ?? '') !== '',
  });
  const activities = createReadOperation({
    operation: countStandaloneActivities,
    transport,
    scope,
    readInput: () => ({ namespace, query: '' }),
  });
  const nexus = createReadOperation({
    operation: countStandaloneNexus,
    transport,
    scope,
    readInput: () => ({ namespace, query: '' }),
  });
  const attributes = createReadOperation({
    operation: searchAttributes,
    transport,
    scope,
    readInput: () => ({ namespace }),
  });
  $effect(() => matching.activate());
  $effect(() => everything.activate());
  $effect(() => activities.activate());
  $effect(() => nexus.activate());
  $effect(() => attributes.activate());

  const toCount = (value: { data: { count: string } } | undefined) =>
    value === undefined ? undefined : Number(value.data.count);
  const matchingCount = $derived(toCount(matching.result));
  const totalCount = $derived(
    (effectiveQuery ?? '') === '' ? matchingCount : toCount(everything.result),
  );
  const activityCount = $derived(toCount(activities.result));
  const nexusCount = $derived(toCount(nexus.result));
  const format = (value: number) => value.toLocaleString('en-US');
  const description = $derived(
    matchingCount === undefined
      ? undefined
      : totalCount === undefined
        ? `${format(matchingCount)} match`
        : `${format(matchingCount)} of ${format(totalCount)} match`,
  );

  const commands = createCommandOperation({
    transport,
    scope,
    invalidate: (invalidates) => {
      if (invalidates.includes('view.list'))
        void views.names.refresh().catch(() => undefined);
      if (invalidates.includes('workflow.search')) {
        void search.refresh().catch(() => undefined);
        void viewRun.first.refresh().catch(() => undefined);
        void matching.refresh().catch(() => undefined);
        void everything.refresh().catch(() => undefined);
      }
    },
  });
  $effect(() => () => commands.dispose());

  let segment = $state('workflows');
  let selected = $state<string[]>([]);
  let startOpen = $state(false);
  let started = $state<StartSummary | undefined>();
  const links = $derived(host().links);

  // A different query, view or namespace is a different list, so what was selected is not.
  const listKey = $derived(
    JSON.stringify([
      scope().connectionId,
      namespace,
      source,
      effectiveQuery,
      requestedView,
    ]),
  );
  $effect(() => {
    void listKey;
    untrack(() => (selected = []));
  });

  const now = $derived.by(() => {
    void entries;
    return Date.now();
  });
  const enriching = $derived(source === 'view' && enrich);
  const rows = $derived(
    entries.map((entry) => {
      const row: ExecutionRow = toRow(entry, now);
      return {
        ...row,
        details: enriching
          ? describeDetail(viewRun.enriched.get(row.id))
          : ({ state: 'not-requested' } as const),
      };
    }),
  );
  const columns = $derived<DataTableColumn[]>([
    {
      key: 'workflowId',
      label: 'Workflow ID',
      rowHeader: true,
      monospace: true,
    },
    { key: 'run', label: 'Run', monospace: true },
    { key: 'type', label: 'Type' },
    { key: 'status', label: 'Status' },
    { key: 'duration', label: 'Duration', align: 'end' },
    ...(enriching ? [{ key: 'details', label: 'Exact-Run details' }] : []),
  ]);
  const detailCounts = $derived(countDetails(rows.map((row) => row.details)));

  const runHref = (row: ExecutionRow) =>
    resolveLink(links, 'run-now', {
      connectionId: scope().connectionId,
      namespace,
      workflowId: row.workflowId,
      runId: row.runId,
    });
  /** A link to Executions that holds a query, which anyone can open. */
  function queryHref(query: string): string | undefined {
    const base = resolveLink(links, 'executions', {
      connectionId: scope().connectionId,
      namespace,
    });
    return base === undefined
      ? undefined
      : `${base}?${new URLSearchParams({ [queryParameter]: query })}`;
  }
  const quoted = (value: string) =>
    `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;

  const selectedIds = $derived([
    ...new Set(
      rows
        .filter((row) => selected.includes(row.id))
        .map((row) => row.workflowId),
    ),
  ]);
  const batchesHref = $derived(
    resolveLink(links, 'batches', {
      connectionId: scope().connectionId,
      namespace,
    }),
  );
  const journalHref = $derived(
    resolveLink(links, 'command-journal', {
      connectionId: scope().connectionId,
    }),
  );

  // A query on a Worker Deployment Version lists the open runs pinned to it. The versions come
  // from the rows themselves, and the query's own version names the one that has drained.
  const queriedVersion = $derived.by(() => {
    const value = queryEquals(
      effectiveQuery ?? '',
      'TemporalWorkerDeploymentVersion',
    );
    return value === undefined ? undefined : parseVersion(value);
  });
  const pinned = $derived(
    queriedVersion === undefined ? [] : pinnedVersions(entries),
  );
  const scheduledBy = $derived(
    queryEquals(effectiveQuery ?? '', 'TemporalScheduledById'),
  );
  const scheduleHref = $derived(
    scheduledBy === undefined
      ? undefined
      : resolveLink(links, 'schedules', {
          connectionId: scope().connectionId,
          namespace,
          scheduleId: scheduledBy,
        }),
  );

  const attributeList = $derived(
    attributes.result === undefined
      ? []
      : attributeEntries(attributes.result.data),
  );

  function commit(query: string) {
    if (source === 'view' && query === (viewQuery ?? '')) return;
    navigation.commitCriteria({ namespace, query });
  }
  function chooseView(name: string | undefined) {
    host().setSearch({
      [viewParameter]: name,
      [queryParameter]: undefined,
      ...(name === undefined ? { [enrichParameter]: undefined } : {}),
    });
  }
  function setEnrich(next: boolean) {
    host().setSearch({ [enrichParameter]: next ? 'on' : undefined });
  }
  // A query is committed with Enter, so a half-typed query is never sent.
  function onSearchKeydown(event: KeyboardEvent) {
    if (event.key !== 'Enter') return;
    if (!(event.target instanceof HTMLInputElement)) return;
    event.preventDefault();
    commit(draft);
  }

  const segments = $derived([
    {
      value: 'workflows',
      label: 'Workflows',
      ...(totalCount === undefined ? {} : { count: totalCount }),
    },
    {
      value: 'activities',
      label: 'Standalone activities',
      ...(activityCount === undefined ? {} : { count: activityCount }),
    },
    {
      value: 'nexus',
      label: 'Nexus operations',
      ...(nexusCount === undefined ? {} : { count: nexusCount }),
    },
  ]);

  /** The standalone features are enabled separately, and a server that has not enabled one says so. */
  const notEnabled = ['DISABLED', 'UNSUPPORTED'];
  function standaloneState(
    read: typeof activities,
    count: number | undefined,
  ): 'loading' | 'not-enabled' | 'none' | 'some' | 'failed' {
    if (read.initialError !== undefined)
      return notEnabled.includes(read.initialError.code)
        ? 'not-enabled'
        : 'failed';
    if (count === undefined) return 'loading';
    return count === 0 ? 'none' : 'some';
  }

  async function loadMore() {
    await (source === 'view' ? viewRun.loadMore() : search.loadMore());
  }
</script>

<div class="page">
  <PageHeader
    headingLevel={1}
    title="Executions"
    {...description === undefined ? {} : { description }}
  >
    {#snippet actions()}
      <Button
        variant="primary"
        size="sm"
        label="Start workflow"
        onclick={() => (startOpen = true)}
      />
    {/snippet}
  </PageHeader>

  {#if started}
    <Callout
      variant="neutral"
      title="Start request sent"
      onDismiss={() => (started = undefined)}
    >
      {started.workflowType} on {started.taskQueue}, workflow ID
      <code>{started.workflowId}</code>{started.checked === 'manifest'
        ? ', checked against the manifest'
        : ', sent without checking'}. The server accepts a start before the run
      exists, so its Run ID is not known yet. A run that later appears under
      this ID does not prove that this request caused it.
      {@const findHref = queryHref(
        `WorkflowId = ${quoted(started.workflowId)}`,
      )}
      {#if journalHref || findHref}
        <span class="follow-ups">
          {#if journalHref}<Link href={journalHref}>
              See it in the command journal
            </Link>{/if}
          {#if findHref}<Link href={findHref}>Find it by Workflow ID</Link>{/if}
        </span>
      {/if}
    </Callout>
  {/if}
  <StartWorkflowDialog
    bind:open={startOpen}
    {commands}
    onstarted={(summary) => (started = summary)}
  />

  <SavedViewsBar
    {views}
    {commands}
    active={source === 'view' || source === 'pending'
      ? requestedView
      : undefined}
    query={draft}
    {enrich}
    run={{
      sinceSeconds: viewRun.view?.sinceSeconds,
      effectiveQuery: viewRun.effectiveQuery,
      asOf: viewRun.asOf,
    }}
    onchoose={chooseView}
    onenrich={setEnrich}
    onremoved={() => chooseView(undefined)}
  />

  <!-- Enter commits the query: a Visibility query is not valid until it is finished. -->
  <div role="presentation" onkeydown={onSearchKeydown}>
    <FilterBar
      aria-label="Execution filters"
      {segments}
      segmentValue={segment}
      searchQuery={draft}
      searchPlaceholder="Visibility query, such as WorkflowType = 'order'"
      onSegmentChange={(value: string) => (segment = value)}
      onSearchChange={(query: string) => (draft = query)}
    />
  </div>

  <TypedFilter
    attributes={attributeList}
    query={draft}
    onadd={(predicate) =>
      commit(draft.trim() ? `${draft.trim()} AND ${predicate}` : predicate)}
  />

  {#if segment === 'workflows'}
    {#if scheduledBy !== undefined}
      <Text variant="caption">
        This query lists every run the schedule
        {#if scheduleHref}<Link href={scheduleHref}>
            {scheduledBy}
          </Link>{:else}<code>{scheduledBy}</code>{/if}
        started.
      </Text>
    {/if}
    {#if queriedVersion !== undefined}
      <Text variant="caption">
        This query lists the open runs still pinned to
        {#if pinned.length > 0}
          {#each pinned as version, index (version.deployment + version.build)}{index >
            0
              ? ', '
              : ''}<code>{version.deployment} {version.build}</code>{/each}
        {:else}
          <code>{queriedVersion.deployment} {queriedVersion.build}</code>
        {/if}. When it returns nothing, the version has drained.
      </Text>
    {/if}

    {#if readError}
      {#if readError.code === 'INVALID_INPUT'}
        <Callout variant="warning" title={readError.message}>
          {readError.code}. The server did not accept this query, so no rows are
          shown. Your query is still in the filter above: change it and press
          Enter.
        </Callout>
      {:else}
        <ReadFailure
          error={readError}
          heading="Workflow executions"
          onretry={() =>
            void (
              source === 'view' ? viewRun.first.refresh() : search.refresh()
            ).catch(() => undefined)}
        />
      {/if}
    {:else if reading}
      <InlineLoading
        status="active"
        description="Reading workflow executions"
      />
    {:else}
      {#if refreshError}
        <Callout variant="warning" title="The list could not be refreshed">
          {refreshError.code}. {refreshError.message} The rows below are from the
          last successful read.
        </Callout>
      {/if}
      {#if rows.length === 0}
        <EmptyState
          headingLevel={2}
          kind={(effectiveQuery ?? '') === '' ? 'first-use' : 'filtered'}
          title="No workflow runs match"
          description={(effectiveQuery ?? '') === ''
            ? `${namespace} has no workflow runs that Visibility lists.`
            : 'Nothing in this namespace matches the query. Check the attribute names and values, or clear the filter.'}
          {...(effectiveQuery ?? '') === ''
            ? {}
            : {
                onClearFilters: () => {
                  draft = '';
                  commit('');
                },
                clearFiltersLabel: 'Clear the filter',
              }}
        />
      {:else}
        <DataTable
          caption="Workflow executions"
          {columns}
          rows={rows as unknown as DataTableRow[]}
          selectable="multiple"
          bind:selectedRowIds={selected}
          rowSelectionLabel={(row) => `Select ${String(row.workflowId)}`}
          stackBelow="640px"
        >
          {#snippet cell(context: DataTableCellContext)}
            {@const row = context.row as unknown as ExecutionRow & {
              details: ReturnType<typeof describeDetail>;
            }}
            {@const href = runHref(row)}
            {#if context.column.key === 'workflowId' || context.column.key === 'run'}
              {#if href}<Link {href}>
                  {String(context.value)}
                </Link>{:else}{String(context.value)}{/if}
            {:else if context.column.key === 'type'}
              {@const typeHref = queryHref(
                `WorkflowType = ${quoted(row.type)}`,
              )}
              {#if typeHref && row.type !== ''}<Link href={typeHref}>
                  {row.type}
                </Link>{:else}{row.type}{/if}
            {:else if context.column.key === 'details'}
              <EnrichmentCell detail={row.details} />
            {:else if context.column.key === 'status'}
              <StatusBadge word={String(context.value)} />
            {:else}
              {String(context.value ?? '')}
            {/if}
          {/snippet}
        </DataTable>
        {#if enriching}
          <Text variant="caption" as="p">
            Exact-Run details cover the first {enrichmentMaximum} rows of each page
            of
            {pageSize}: {detailCounts.observed} described, {detailCounts.forbidden}
            not authorized, {detailCounts.missing} not found{#if detailCounts.other},
              {detailCounts.other}
              unavailable{/if}, {detailCounts.skipped} not requested. A row that is
            not authorized or not found is still a row of the view. The rows and the
            next-page cursor are the same as without details, and Load more reads
            the next page and describes its first {enrichmentMaximum}.
          </Text>
        {/if}
        {#if paginationError}
          <Text variant="caption" as="p">
            The next page could not be read: {paginationError.code}. {paginationError.message}
          </Text>
        {/if}
        <LoadMore
          hasMore={cursor !== undefined}
          loadedCount={rows.length}
          {...matchingCount === undefined
            ? {}
            : { totalCount: Math.max(matchingCount, rows.length) }}
          countNoun="runs"
          itemLabel="runs"
          onLoadMore={loadMore}
        />
      {/if}
    {/if}
  {:else}
    {@const activity = segment === 'activities'}
    {@const read = activity ? activities : nexus}
    {@const count = activity ? activityCount : nexusCount}
    {@const state = standaloneState(read, count)}
    {@const noun = activity ? 'activities' : 'Nexus operations'}
    {#if state === 'not-enabled'}
      <Text>
        Standalone {noun} are a separately enabled server feature. This server does
        not enable it.
      </Text>
    {:else if state === 'failed' && read.initialError}
      <Callout
        variant="warning"
        title={`Standalone ${noun} could not be counted`}
      >
        {read.initialError.code}. {read.initialError.message}
      </Callout>
    {:else if state === 'loading'}
      <InlineLoading
        status="active"
        description={`Counting standalone ${noun}`}
      />
    {:else if state === 'none'}
      <Text>No standalone {noun} exist in this namespace yet.</Text>
    {:else}
      <Text>
        {format(count ?? 0)} standalone {noun}
        {count === 1 ? 'exists' : 'exist'} in this namespace. This page lists workflow
        runs; a standalone {activity ? 'activity' : 'Nexus operation'} opens from
        a link to it.
      </Text>
    {/if}
  {/if}
</div>

{#if selected.length > 0}
  <DockedActionBar label="Selected runs">
    <Text as="span">
      {selected.length} selected{exceedsBatchLimit(selectedIds)
        ? `. A batch takes at most ${maximumBatchSelection}, so the first ${maximumBatchSelection} go`
        : ''}
    </Text>
    {#snippet actions()}
      {#if batchesHref}
        <Button
          variant="primary"
          size="sm"
          label={`Start a batch on ${selectedIds.length}`}
          href={batchSelectionHref(batchesHref, selectedIds)}
        />
      {:else}
        <Button
          variant="primary"
          size="sm"
          label={`Start a batch on ${selectedIds.length}`}
          disabled
        />
      {/if}
      <Button
        variant="ghost"
        size="sm"
        label="Clear selection"
        onclick={() => (selected = [])}
      />
    {/snippet}
  </DockedActionBar>
{/if}

<style>
  .page {
    display: grid;
    gap: var(--cinder-space-4);
  }
  code {
    font-family: var(--cinder-font-mono);
    overflow-wrap: anywhere;
  }
  /* Each follow-up link sits on its own line when the notice is narrow, so two links never share
     a wrapped line and cross each other's boxes. */
  .follow-ups {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-1) var(--cinder-space-4);
    margin-block-start: var(--cinder-space-2);
  }
</style>

<script lang="ts">
  // Executions: the workflow runs of a namespace, searched with a Visibility query or through a
  // saved view. A row names its run, its type and its status. Rows can be selected to start a
  // batch on their workflow ids, and a workflow can be started from here. Archive search and
  // signal-with-start are not here, because the design draws no control for either.
  import {
    Button,
    Callout,
    Checkbox,
    DataTable,
    DockedActionBar,
    FilterBar,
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
  import { untrack, type Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import {
    createWorkflowSearchResource,
    getTemporalTransport,
  } from 'temporal-svelte';
  import { referenceKey, type OperationError } from 'temporal-web';
  import ErrorMessage from '../../components/error-message.svelte';
  import Footnote from '../../components/footnote.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import StateGate from '../../components/state-gate.svelte';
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
  import SavedViewsBar from './components/saved-views-bar.svelte';
  import StartWorkflowDialog from './components/start-workflow-dialog.svelte';
  import StandaloneList from './components/standalone-list.svelte';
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
  /** Whether the list is the whole namespace, so an empty one means nothing has run here yet. */
  const unfiltered = $derived((effectiveQuery ?? '') === '');

  let segment = $state('workflows');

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
  // A count belongs to a list that was read: while the rows are loading or the read failed, the
  // headline says nothing about them. The Workflows segment beside it already carries the count of
  // the runs that match, so the headline never repeats it: it says what the list is and, when a
  // query narrows it, what it is out of. The line itself is always there, so what arrives moves
  // nothing.
  const description = $derived(
    segment !== 'workflows' ||
      reading ||
      readError !== undefined ||
      matchingCount === undefined
      ? '\u00a0'
      : (effectiveQuery ?? '') === ''
        ? 'Every workflow run in this namespace.'
        : totalCount === undefined
          ? 'The runs that match the query.'
          : `The runs that match the query, out of ${format(totalCount)} in this namespace.`,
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
  // A phone gets stacked cards; a wide screen keeps the plain table, whose columns size to their
  // content. Cinder's fit table shares the width evenly, which would wrap a long Workflow ID.
  const phone = new MediaQuery('max-width: 699px');
  const columns = $derived<DataTableColumn[]>([
    {
      key: 'workflowId',
      label: 'Workflow ID',
      rowHeader: true,
      monospace: true,
    },
    { key: 'run', label: 'Run', monospace: true },
    { key: 'type', label: 'Type', monospace: true },
    { key: 'status', label: 'Status' },
    { key: 'duration', label: 'Duration', align: 'end' },
    ...(enriching ? [{ key: 'details', label: 'Exact-Run details' }] : []),
  ]);
  const detailCounts = $derived(countDetails(rows.map((row) => row.details)));
  const gateState = $derived<'loading' | 'empty' | 'loaded'>(
    reading ? 'loading' : rows.length === 0 ? 'empty' : 'loaded',
  );
  /** A namespace with no runs at all: the empty state carries the one Start action. */
  const firstUse = $derived(
    segment === 'workflows' &&
      readError === undefined &&
      gateState === 'empty' &&
      unfiltered,
  );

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
  /** The server's own words, started with a capital so they read as a sentence. */
  const sentenceCase = (message: string) =>
    message.replace(/^./, (letter) => letter.toUpperCase());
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

  // The counts of the three segments arrive together, once the list they sit beside has been read,
  // so one count never appears and moves its neighbours while the others are still unknown.
  const countsShown = $derived(!reading && readError === undefined);
  const segments = $derived([
    {
      value: 'workflows',
      label: 'Workflows',
      ...(countsShown && matchingCount !== undefined
        ? { count: matchingCount }
        : {}),
    },
    {
      value: 'activities',
      label: 'Standalone activities',
      ...(countsShown && activityCount !== undefined
        ? { count: activityCount }
        : {}),
    },
    {
      value: 'nexus',
      label: 'Nexus operations',
      ...(countsShown && nexusCount !== undefined ? { count: nexusCount } : {}),
    },
  ]);

  async function loadMore() {
    await (source === 'view' ? viewRun.loadMore() : search.loadMore());
  }
</script>

<div class="page">
  <PageHeader headingLevel={1} title="Executions" {description}>
    {#snippet actions()}
      {#if !firstUse}
        <Button
          variant="primary"
          size="sm"
          label="Start workflow"
          onclick={() => (startOpen = true)}
        />
      {/if}
    {/snippet}
  </PageHeader>

  {#if started}
    <Callout
      variant="neutral"
      title="Start request sent"
      onDismiss={() => (started = undefined)}
    >
      <code>{started.workflowType}</code> on <code>{started.taskQueue}</code>,
      workflow ID <code>{started.workflowId}</code>{started.checked ===
      'manifest'
        ? ', checked against the manifest'
        : ', sent without checking'}. The server accepts a start before the run
      exists, so its Run ID is not known yet.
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

  <!-- Saved views and the typed filter are queries over workflows. -->
  {#if segment === 'workflows'}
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
  {/if}

  <!-- Enter commits the query: a Visibility query is not valid until it is finished. -->
  <div role="presentation" onkeydown={onSearchKeydown}>
    <FilterBar
      aria-label="Execution filters"
      {segments}
      segmentsLabel="Show"
      segmentValue={segment}
      searchVisible={segment === 'workflows'}
      searchQuery={draft}
      searchPlaceholder="Filter with a Visibility query"
      onSegmentChange={(value: string) => (segment = value)}
      onSearchChange={(query: string) => (draft = query)}
    />
  </div>

  {#if segment === 'workflows'}
    <TypedFilter
      attributes={attributeList}
      query={draft}
      rejected={readError?.code === 'INVALID_INPUT'}
      onadd={(predicate) =>
        commit(draft.trim() ? `${draft.trim()} AND ${predicate}` : predicate)}
    />
  {/if}

  {#if segment === 'workflows'}
    {#if scheduledBy !== undefined}
      <Text variant="caption">
        This query lists every run the schedule
        {#if scheduleHref}<Link href={scheduleHref}>
            <code>{scheduledBy}</code>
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
        <Callout variant="danger" title="The server did not accept this query">
          <ErrorMessage
            message="No rows are shown. Your query is still in the filter above: change it and press Enter."
            code={readError.code}
          >
            The server said: {sentenceCase(readError.message)}
          </ErrorMessage>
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
    {:else}
      {#if refreshError}
        <Callout variant="danger" title="The list could not be refreshed">
          <ErrorMessage message={refreshError.message} code={refreshError.code}>
            The rows below are from the last successful read.
          </ErrorMessage>
        </Callout>
      {/if}
      <StateGate
        state={gateState}
        noun="workflow runs"
        shape={{
          kind: 'table',
          labels: ['Workflow ID', 'Run', 'Type', 'Status', 'Duration'],
          rows: pageSize,
          // The stacked card is 159.5px; on a touch screen every labelled row takes 44px, 257.5px.
          row: [40.5, 159.5, 257.5],
          selectable: true,
          widths: ['22%', '19%', '15%', '22%', '18%'],
          align: ['start', 'start', 'start', 'start', 'end'],
          footer: true,
        }}
        empty={unfiltered
          ? {
              title: 'No executions yet',
              description:
                'A workflow you start in this namespace appears here.',
              icon: emptyIcon as Snippet,
              actions: [
                { label: 'Start workflow', onclick: () => (startOpen = true) },
              ],
            }
          : {
              kind: 'filtered',
              title: 'No workflow runs match',
              description:
                'Nothing in this namespace matches the query. Check the attribute names and values, or clear the filter.',
              onClearFilters: () => {
                draft = '';
                commit('');
              },
            }}
      >
        <div class="results">
          {#if phone.current}
            <!-- The stacked cards have no header row to hold select-all, so it is a row of its own. -->
            <div class="select-all">
              <Checkbox
                id="select-all-runs"
                label="Select all runs shown"
                checked={selected.length === rows.length}
                indeterminate={selected.length > 0 &&
                  selected.length < rows.length}
                onValueChange={(next) =>
                  (selected = next ? rows.map((row) => row.id) : [])}
              />
            </div>
          {/if}
          <DataTable
            caption="Workflow executions"
            {columns}
            rows={rows as unknown as DataTableRow[]}
            selectable="multiple"
            bind:selectedRowIds={selected}
            rowSelectionLabel={(row) => `Select ${String(row.workflowId)}`}
            fit={phone.current}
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
            <Footnote>
              Exact-Run details: {detailCounts.observed} described, {detailCounts.forbidden}
              not authorized, {detailCounts.missing} not found{#if detailCounts.other},
                {detailCounts.other}
                unavailable{/if}, {detailCounts.skipped} not requested. A row that
              is not authorized or not found is still a row of the view.
            </Footnote>
          {/if}
          {#if paginationError}
            <Footnote>
              <ErrorMessage
                message="The next page could not be read"
                code={paginationError.code}
              >
                {paginationError.message}
              </ErrorMessage>
            </Footnote>
          {/if}
        </div>
        <!-- The headline above states how many runs match, so the footer counts only while there is
             more to load, beside the button that loads it. -->
        <LoadMore
          hasMore={cursor !== undefined}
          loadedCount={rows.length}
          {...matchingCount === undefined || cursor === undefined
            ? {}
            : { totalCount: Math.max(matchingCount, rows.length) }}
          countNoun="runs"
          itemLabel="runs"
          onLoadMore={loadMore}
        />
      </StateGate>
    {/if}
  {:else}
    <StandaloneList
      kind={segment === 'activities' ? 'activities' : 'nexus'}
      count={segment === 'activities' ? activityCount : nexusCount}
      icon={emptyIcon as Snippet}
    />
  {/if}
</div>

{#snippet emptyIcon()}
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
{/snippet}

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
  .results {
    min-inline-size: 0;
  }
  .select-all {
    padding-block-end: var(--cinder-space-2);
  }
  .page {
    display: grid;
    gap: var(--cinder-space-4);
  }
  /* Cinder's FilterBar chooses its phone form in script, so the server's HTML is the wide form
     with the search field squeezed to no width, its input and button spilling 25px past the page
     edge at 390px. Until the app runs, the squeezed field is clipped to its own box. See
     documentation/temporal-ui/cinder-changes.md. */
  :global(html:not([data-temporal-ui-hydrated]))
    .page
    :global(.cinder-filter-bar__search) {
    overflow: clip;
  }
  /* A stacked row's selection checkbox sits on the title's line at the trailing edge instead of a
     line of its own, above the title link Cinder stretches over the whole row. The cards have a
     select-all row of their own on this page, so the visually hidden header checkbox, which Cinder
     leaves on top of the first row's title, is taken out. Both go when Cinder's stacked rows lay
     the selection out themselves. */
  .page
    :global(
      .cinder-table[data-cinder-stack-card] .cinder-table__cell--selection
    ) {
    grid-column: 3;
    grid-row: 1;
    order: 0;
    align-self: center;
    position: relative;
    z-index: 1;
  }
  /* The checkbox's 44px touch target reaches 13px past its box, and the table clips what is past its
     edge, so a row that holds one keeps a larger inset at its end than the application's stacked
     row rule gives. */
  .page
    :global(
      .cinder-table[data-cinder-stack-card]
        .cinder-table__row:has(> .cinder-table__cell--selection)
    ) {
    padding-inline-end: var(--cinder-space-4);
  }
  .page
    :global(
      .cinder-table[data-cinder-stack-card]
        .cinder-table__header-cell--selection
    ) {
    display: none;
  }
  /* A stacked card has no header row and Cinder draws its title with no label. The title is a
     Workflow ID, so it says so, in the column's own header text above it. Generated content, so it
     stays outside the title's clamp and the text its tooltip carries. */
  .page
    :global(
      .cinder-table[data-cinder-stack-card]
        .cinder-table__body
        .cinder-table__cell[data-cinder-stack-title]::before
    ) {
    content: attr(data-cinder-stack-label);
    display: block;
    color: var(--cinder-text-muted);
    font-family: var(--cinder-font-sans);
    font-size: var(--cinder-text-sm);
    font-weight: var(--cinder-font-normal);
  }
  /* On a touch screen the Run and Type links take 44px each and Status and Duration take a line, so
     the rows of a stacked card were 48, 16 and 4px apart. Every labelled row takes the touch height
     there, so the rows keep one pitch whatever each holds. */
  @media (pointer: coarse) {
    .page
      :global(
        .cinder-table[data-cinder-stack-card]
          .cinder-table__body
          .cinder-table__cell[data-cinder-stack-label]:not(
            [data-cinder-stack-title]
          )
      ) {
      min-block-size: var(--cinder-touch-target-min);
    }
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

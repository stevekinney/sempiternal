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
    Link,
    LoadMore,
    PageHeader,
    Skeleton,
    Text,
  } from '@lostgradient/cinder';
  import type {
    DataTableCellContext,
    DataTableColumn,
    DataTableRow,
  } from '@lostgradient/cinder';
  import { tick, untrack, type Snippet } from 'svelte';
  import {
    createWorkflowSearchResource,
    getTemporalTransport,
  } from 'temporal-svelte';
  import type { OperationError } from 'sempiternal-web';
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
  import { localTime } from '../../lib/time.js';
  import { createCommandOperation } from '../../resources/command-operation.svelte.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import { createGatedRead } from './resources/gated-read.svelte.js';
  import EnrichmentCell from './components/enrichment-cell.svelte';
  import ExecutionsControls from './components/executions-controls.svelte';
  import StartWorkflowDialog from './components/start-workflow-dialog.svelte';
  import StandaloneList from './components/standalone-list.svelte';
  import ViewsControls from './components/views-controls.svelte';
  import { countDetails, describeDetail } from './lib/enrichment.js';
  import {
    pinnedVersions,
    queryEquals,
    parseVersion,
    toRow,
    type ExecutionRow,
  } from './lib/execution-rows.js';
  import { viewTitle } from './lib/view-model.js';
  import { attributeEntries } from './lib/query-clauses.js';
  import {
    catalogFor,
    chipsOf,
    parseQuery,
    serializeParts,
  } from './lib/query-parts.js';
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

  // The query in the box. It is the address's query, or the one the open view runs, so the server's
  // first paint already shows it; typing in the box or a chip changes the address, which leaves the
  // view.
  const viewQuery = $derived(viewRun.view?.preset.criteria.query);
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
  /** What the query box shows: the query the rows were read with, and the view's own while that is pending. */
  const shownQuery = $derived(
    source === 'search' ? urlQuery : (effectiveQuery ?? viewQuery ?? ''),
  );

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
  // header says nothing about them. The header's status is the one place the count of the runs that
  // match is said, so the kinds beside the filters never repeat it as prose.
  const headerCount = $derived.by(() => {
    if (segment === 'activities')
      return activityCount === undefined
        ? undefined
        : `${format(activityCount)} activities`;
    if (segment === 'nexus')
      return nexusCount === undefined
        ? undefined
        : `${format(nexusCount)} Nexus operations`;
    if (reading || readError !== undefined || matchingCount === undefined)
      return undefined;
    const runs = (count: number) => (count === 1 ? 'run' : 'runs');
    return (effectiveQuery ?? '') === '' || totalCount === undefined
      ? `${format(matchingCount)} ${runs(matchingCount)}`
      : `${format(matchingCount)} of ${format(totalCount)} ${runs(totalCount)} match`;
  });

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
  // Use the results column's width, so the table and its bulk-selection control switch together.
  // The table stacks below 40rem of it (640px at 100% text), as every list's table does, so enlarged
  // text stacks it instead of running it past the screen; the width is compared in pixels of the
  // root's text size, read again whenever the column's width changes.
  const stackWidthRem = 40;
  let resultsWidth = $state<number>();
  let rootTextSize = $state(16);
  $effect(() => {
    if (resultsWidth === undefined) return;
    const size = Number.parseFloat(
      getComputedStyle(document.documentElement).fontSize,
    );
    if (Number.isFinite(size) && size > 0) rootTextSize = size;
  });
  const tableForm = $derived(
    (resultsWidth ?? 0) >= stackWidthRem * rootTextSize,
  );
  const workflowIdTailLength = 12;
  // Stacked cards have no header row, so select-all is a line of the More menu while they are drawn.
  const columns = $derived<DataTableColumn[]>([
    {
      key: 'workflowId',
      label: 'Workflow ID',
      rowHeader: true,
      monospace: true,
      sizing: 'fill',
      truncate: tableForm,
    },
    { key: 'run', label: 'Run', monospace: true, sizing: 'content' },
    { key: 'type', label: 'Type', monospace: true, sizing: 'content' },
    { key: 'status', label: 'Status', sizing: 'content' },
    { key: 'duration', label: 'Duration', align: 'end', sizing: 'content' },
    ...(enriching
      ? [
          {
            key: 'details',
            label: 'Exact-Run details',
            sizing: 'content' as const,
          },
        ]
      : []),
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

  const allShownSelected = $derived(
    rows.length > 0 && rows.every((row) => selected.includes(row.id)),
  );

  function selectShown() {
    selected = rows.map((row) => row.id);
  }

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
  const attributeState = $derived<'ready' | 'loading' | 'failed'>(
    attributes.result !== undefined
      ? 'ready'
      : attributes.initialError !== undefined
        ? 'failed'
        : 'loading',
  );
  // The query is read against the namespace's attributes, or the system ones until they are known.
  const catalog = $derived(catalogFor(attributeList));
  const rejected = $derived(readError?.code === 'INVALID_INPUT');
  // How many runs each status has under the other filters: the query without its status clause,
  // grouped by status. Visibility groups only by status, and not every store can group at all, so a
  // read that fails simply leaves the counts out.
  const statusBase = $derived.by(() => {
    const parsed = parseQuery(catalog, shownQuery);
    if (parsed.rejected) return undefined;
    const status = chipsOf(catalog, parsed.parts).find(
      (chip) => chip.kind === 'status',
    );
    const kept = status
      ? parsed.parts.filter((_, index) => index !== status.index)
      : parsed.parts;
    return serializeParts(catalog, kept);
  });
  const statusGroups = createGatedRead({
    operation: countWorkflows,
    transport,
    scope,
    readInput: () => ({
      criteria: {
        namespace,
        query: `${statusBase ?? ''} GROUP BY ExecutionStatus`.trim(),
      },
    }),
    enabled: () =>
      segment === 'workflows' &&
      source !== 'pending' &&
      !reading &&
      readError === undefined &&
      statusBase !== undefined,
  });
  $effect(() => statusGroups.activate());
  const statusCounts = $derived.by(() => {
    const groups = statusGroups.result?.data.groups;
    if (groups === undefined || groups.length === 0) return undefined;
    const counts: Record<string, number> = {};
    for (const group of groups) {
      const word = decodeGroupValue(group.groupValues[0]);
      if (word !== undefined) counts[word] = Number(group.count);
    }
    return counts;
  });
  /** A group's value is a payload holding a JSON string, such as `"Running"`. */
  function decodeGroupValue(
    payload: { data?: string | undefined } | undefined,
  ): string | undefined {
    if (payload?.data === undefined) return undefined;
    try {
      const value: unknown = JSON.parse(atob(payload.data));
      return typeof value === 'string'
        ? value.replace(/^WORKFLOW_EXECUTION_STATUS_/, '')
        : undefined;
    } catch {
      return undefined;
    }
  }
  // The type picker lists the types the loaded rows hold: Temporal has no call that lists every type.
  const typeNames = $derived(
    [
      ...new Set(rows.map((row) => row.type).filter((type) => type !== '')),
    ].sort((left, right) => left.localeCompare(right, 'en')),
  );
  const workflowIds = $derived(
    [...new Set(rows.map((row) => row.workflowId))].slice(0, 40),
  );

  // A query written in the box or by a chip is the person's own, so it leaves any saved view.
  function commit(query: string) {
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
  /** What a save or a delete of a view did, said once above the rows. */
  let viewNotice = $state.raw<
    | { kind: 'done'; verb: string; name: string; rest?: string }
    | { kind: 'failed'; error: OperationError }
    | undefined
  >();

  // The kinds carry the namespace's counts, which arrive together once the list beside them has
  // been read, as placeholders until then, so no count appears and moves its neighbours. A count the
  // server could not give is left out.
  const countsShown = $derived(!reading && readError === undefined);
  function kindCount(
    value: number | undefined,
    failed: boolean,
  ): number | 'pending' | undefined {
    // A list that could not be read has counts that will not arrive, so none is promised.
    if (failed || readError !== undefined) return undefined;
    return countsShown && value !== undefined ? value : 'pending';
  }
  const segments = $derived([
    {
      value: 'workflows',
      label: 'Workflows',
      name: 'Workflows',
      count: kindCount(totalCount, false),
    },
    {
      value: 'activities',
      label: 'Activities',
      name: 'Standalone activities',
      count: kindCount(activityCount, activities.initialError !== undefined),
    },
    {
      value: 'nexus',
      label: 'Nexus',
      name: 'Nexus operations',
      count: kindCount(nexusCount, nexus.initialError !== undefined),
    },
  ]);
  const viewChip = $derived(
    source === 'view' || source === 'pending'
      ? requestedView === undefined
        ? null
        : {
            name: viewTitle(requestedView),
            tooltip:
              viewRun.asOf === undefined
                ? requestedView
                : `${requestedView}. As of ${localTime(viewRun.asOf, true)}. Next pages use the same time.`,
          }
      : null,
  );

  async function loadMore() {
    await (source === 'view' ? viewRun.loadMore() : search.loadMore());
  }
</script>

{#snippet headerStatus()}
  {#if reading}
    <Skeleton width="6rem" height="1.25rem" label="Loading the count" />
  {:else if headerCount !== undefined}
    <span role="status" aria-live="polite">{headerCount}</span>
  {/if}
{/snippet}

<div class="page">
  <!-- The count is the header's inline status, so it shares the title's line on a wide screen, and
       on a phone Views, More and Start workflow share the count's line instead of taking one of their
       own. -->
  <PageHeader
    headingLevel={1}
    title="Executions"
    status={reading || headerCount !== undefined
      ? (headerStatus as Snippet)
      : undefined}
    statusPlacement="inline"
    narrowActions="beside-status"
  >
    {#snippet actions()}
      {#if !firstUse}
        <div class="header-actions">
          <ViewsControls
            {views}
            {commands}
            active={source === 'view' || source === 'pending'
              ? requestedView
              : undefined}
            query={shownQuery}
            {enrich}
            onchoose={chooseView}
            onenrich={setEnrich}
            onremoved={() => chooseView(undefined)}
            disabled={segment !== 'workflows'}
            onnotice={(notice) => (viewNotice = notice)}
            selectAll={resultsWidth !== undefined &&
            !tableForm &&
            rows.length > 0
              ? {
                  checked: allShownSelected,
                  onchange: (next) => {
                    if (next) selectShown();
                    else selected = [];
                  },
                }
              : undefined}
          />
          <Button
            variant="primary"
            size="sm"
            label="Start workflow"
            onclick={() => (startOpen = true)}
          />
        </div>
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
          {#if journalHref}<Link href={journalHref} underline="always">
              See it in the command journal
            </Link>{/if}
          {#if findHref}<Link href={findHref} underline="always">
              Find it by Workflow ID
            </Link>{/if}
        </span>
      {/if}
    </Callout>
  {/if}
  <StartWorkflowDialog
    bind:open={startOpen}
    {commands}
    onstarted={(summary) => (started = summary)}
  />

  {#if viewNotice?.kind === 'done'}
    <Callout
      variant="neutral"
      title={`${viewNotice.verb} view ${viewNotice.name}`}
      onDismiss={() => (viewNotice = undefined)}
    >
      {viewNotice.rest ?? ''}
    </Callout>
  {:else if viewNotice?.kind === 'failed'}
    <Callout
      variant="warning"
      title="The view was not deleted"
      onDismiss={() => (viewNotice = undefined)}
    >
      <ErrorMessage
        message={viewNotice.error.message}
        code={viewNotice.error.code}
      />
    </Callout>
  {/if}

  {#if !firstUse}
    <ExecutionsControls
      query={shownQuery}
      onquery={commit}
      {segments}
      segmentValue={segment}
      onsegment={(value) => (segment = value)}
      {catalog}
      {typeNames}
      {workflowIds}
      {statusCounts}
      view={viewChip}
      onviewexit={() => commit(shownQuery)}
      disabled={segment !== 'workflows'}
      attributes={attributeState}
      onretryattributes={() => void attributes.refresh().catch(() => undefined)}
      {rejected}
      reportedNames={attributeList.map((item) => item.name)}
    />
  {/if}

  {#if segment === 'workflows'}
    {#if scheduledBy !== undefined}
      <Text variant="caption">
        This query lists every run the schedule
        {#if scheduleHref}<Link href={scheduleHref} underline="always">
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
            message="No rows are shown. Your query is still in the box above: change it and press Enter."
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
          // A loaded row that is not the last holds its 1px rule: 40.5px wide and 159.5px stacked. On a
          // touch screen the Run and Type links take 44px each and Status and Duration stay a line,
          // 208.5px.
          row: [40.5, 159.5, 208.5],
          lastRowHasNoRule: true,
          selectable: true,
          // The cards select all from the More menu, so there is no select-all line above them.
          selectAllRow: false,
          widths: ['46%', '10%', '18%', '12%', '10%'],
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
                commit('');
                void tick().then(() =>
                  document.getElementById('visibility-query')?.focus(),
                );
              },
            }}
      >
        <div class="results" bind:clientWidth={resultsWidth}>
          <DataTable
            caption="Workflow executions"
            {columns}
            rows={rows as unknown as DataTableRow[]}
            selectable="multiple"
            bind:selectedRowIds={selected}
            rowSelectionLabel={(row) => `Select ${String(row.workflowId)}`}
            fit
            stackBelow={`${stackWidthRem}rem`}
          >
            {#snippet cell(context: DataTableCellContext)}
              {@const row = context.row as unknown as ExecutionRow & {
                details: ReturnType<typeof describeDetail>;
              }}
              {@const href = runHref(row)}
              {#if context.column.key === 'workflowId'}
                {@const workflowId = row.workflowId}
                {#snippet idText()}
                  {#if tableForm}
                    {@const characters = Array.from(workflowId)}
                    <span class="workflow-id-line">
                      <span class="workflow-id-head">
                        {characters.slice(0, -workflowIdTailLength).join('')}
                      </span><span class="workflow-id-tail">
                        {characters.slice(-workflowIdTailLength).join('')}
                      </span>
                    </span>
                  {:else}
                    <span class="workflow-id-wrapped">{workflowId}</span>
                  {/if}
                {/snippet}
                {#if href}
                  <Link {href} aria-label={workflowId} title={workflowId}>
                    {@render idText()}
                  </Link>
                {:else}
                  {@render idText()}
                {/if}
              {:else if context.column.key === 'run'}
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
          href={`${batchSelectionHref(batchesHref, selectedIds)}&from=executions&count=${selectedIds.length}`}
        />
      {:else}
        <Button
          variant="primary"
          size="sm"
          label={`Start a batch on ${selectedIds.length}`}
          disabled
        />
      {/if}
      {#if !tableForm}
        <Button
          variant="ghost"
          size="sm"
          label="Select all shown"
          aria-disabled={allShownSelected}
          onclick={() => {
            if (!allShownSelected) selectShown();
          }}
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
  .page {
    display: grid;
    gap: var(--cinder-space-4);
  }
  .header-actions {
    display: flex;
    align-items: center;
    gap: var(--cinder-space-3);
  }
  /* A stacked row's selection checkbox sits on the title's line at the trailing edge instead of a
     line of its own, above the title link Cinder stretches over the whole row. The cards select
     all from the More menu in the header, so the visually hidden header checkbox, which Cinder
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
  code {
    font-family: var(--cinder-font-mono);
    overflow-wrap: anywhere;
  }
  /* Keep distinguishing suffixes visible in the one-line table. Cards have room to wrap. */
  .workflow-id-line {
    display: flex;
    min-inline-size: 0;
  }
  .workflow-id-head {
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .workflow-id-tail {
    flex: none;
    white-space: nowrap;
  }
  .workflow-id-wrapped {
    overflow-wrap: anywhere;
  }
  .results :global(.cinder-table__cell-title):has(.workflow-id-wrapped) {
    display: block;
    overflow: visible;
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

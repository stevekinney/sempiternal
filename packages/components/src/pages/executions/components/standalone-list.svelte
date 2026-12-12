<script lang="ts">
  // The standalone segments of Executions: the standalone activities or Nexus operations of the
  // namespace, as a list with the same columns and states as the workflow table. Only the first
  // page is read, and the pager line under it says how many exist.
  import { Callout, DataTable, Link, LoadMore } from '@lostgradient/cinder';
  import type {
    DataTableCellContext,
    DataTableColumn,
    DataTableRow,
  } from '@lostgradient/cinder';
  import type { Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import { approximateMilliseconds, type PreciseTime } from 'sempiternal-web';
  import ReadFailure from '../../../components/read-failure.svelte';
  import StateGate from '../../../components/state-gate.svelte';
  import StatusBadge from '../../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { resolveLink } from '../../../host/links.js';
  import { createGatedRead } from '../resources/gated-read.svelte.js';
  import { shortRun } from '../../../lib/run/identifiers.js';
  import { durationText, statusWord } from '../lib/execution-rows.js';
  import {
    listStandaloneActivities,
    listStandaloneNexus,
  } from '../operations.js';

  let {
    kind,
    count,
    icon,
  }: {
    kind: 'activities' | 'nexus';
    /** How many exist, from the count the segment label also shows. */
    count: number | undefined;
    icon: Snippet;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const namespace = $derived(scope().namespace ?? '');
  const noun = $derived(
    kind === 'activities'
      ? 'standalone activities'
      : 'standalone Nexus operations',
  );
  const heading = $derived(
    noun.replace(/^./, (letter) => letter.toUpperCase()),
  );

  const activities = createGatedRead({
    operation: listStandaloneActivities,
    transport,
    scope,
    readInput: () => ({ namespace, query: '' }),
    enabled: () => kind === 'activities',
  });
  const nexus = createGatedRead({
    operation: listStandaloneNexus,
    transport,
    scope,
    readInput: () => ({ namespace, query: '' }),
    enabled: () => kind === 'nexus',
  });
  $effect(() => activities.activate());
  $effect(() => nexus.activate());

  const read = $derived(kind === 'activities' ? activities : nexus);
  const now = $derived.by(() => {
    void read.result;
    return Date.now();
  });

  const milliseconds = (time: PreciseTime | undefined) =>
    time === undefined ? undefined : approximateMilliseconds(time);
  const duration = (
    scheduled: PreciseTime | undefined,
    closed: PreciseTime | undefined,
  ) => {
    const start = milliseconds(scheduled);
    if (start === undefined) return '';
    return durationText((milliseconds(closed) ?? now) - start);
  };

  type Row = {
    id: string;
    identifier: string;
    runId: string;
    run: string;
    type: string;
    status: string;
    duration: string;
  };
  const rows = $derived.by((): Row[] => {
    if (kind === 'activities')
      return (activities.result?.data.entries ?? []).map((entry) => ({
        id: `${entry.activityId}/${entry.runId}`,
        identifier: entry.activityId,
        runId: entry.runId,
        run: shortRun(entry.runId),
        type: entry.activityType ?? '',
        status: statusWord(entry.status),
        duration: duration(entry.scheduledAt, entry.closedAt),
      }));
    return (nexus.result?.data.entries ?? []).map((entry) => ({
      id: `${entry.operationId}/${entry.runId}`,
      identifier: entry.operationId,
      runId: entry.runId,
      run: shortRun(entry.runId),
      type: [entry.service, entry.operation].filter(Boolean).join('.'),
      status: statusWord(entry.status),
      duration: duration(entry.scheduledAt, entry.closedAt),
    }));
  });

  // Cinder's fit table shares the width evenly unless its columns are sized, which cut every long
  // ID to the same two-line prefix. The short columns take their content's width and the ID the
  // rest, so the IDs read whole.
  const columns = $derived<DataTableColumn[]>([
    {
      key: 'identifier',
      label: kind === 'activities' ? 'Activity ID' : 'Operation ID',
      rowHeader: true,
      monospace: true,
      sizing: 'fill',
    },
    { key: 'run', label: 'Run', monospace: true, sizing: 'content' },
    {
      key: 'type',
      label: kind === 'activities' ? 'Type' : 'Service and operation',
      monospace: true,
      sizing: 'content',
    },
    { key: 'status', label: 'Status', sizing: 'content' },
    { key: 'duration', label: 'Duration', align: 'end', sizing: 'content' },
  ]);
  const state = $derived<'loading' | 'empty' | 'loaded'>(
    read.result === undefined
      ? 'loading'
      : rows.length === 0
        ? 'empty'
        : 'loaded',
  );

  function href(row: Row): string | undefined {
    const parameters = {
      connectionId: scope().connectionId,
      namespace,
      runId: row.runId,
    };
    return kind === 'activities'
      ? resolveLink(host().links, 'standalone-activity', {
          ...parameters,
          activityId: row.identifier,
        })
      : resolveLink(host().links, 'standalone-nexus', {
          ...parameters,
          operationId: row.identifier,
        });
  }
</script>

{#if read.initialError?.code === 'DISABLED'}
  <!-- The server decides whether these exist at all, so the page says the feature is separate before
       anything else, and that nothing is listed because this server has not enabled it. -->
  <div data-read-failure="DISABLED">
    <Callout
      variant="info"
      title={`${heading} are a separately enabled server feature`}
    >
      This server has not enabled them, so there is nothing to list. Enable the
      feature on the server and they appear here.
    </Callout>
  </div>
{:else if read.initialError}
  <ReadFailure
    error={read.initialError}
    {heading}
    onretry={() => void read.refresh().catch(() => undefined)}
  />
{:else}
  <StateGate
    {state}
    {noun}
    shape={{
      kind: 'table',
      labels: columns.map((column) => column.label),
      rows: 6,
      row: [41, 140],
    }}
    empty={{
      title: `No ${noun}`,
      description: 'None exist in this namespace.',
      icon,
    }}
  >
    <div class="results">
      <DataTable
        caption={heading}
        {columns}
        rows={rows as unknown as DataTableRow[]}
        fit
        stackBelow="40rem"
      >
        {#snippet cell(context: DataTableCellContext)}
          {@const row = context.row as unknown as Row}
          {#if context.column.key === 'status'}
            <StatusBadge word={String(context.value)} />
          {:else if context.column.key === 'identifier'}
            {@const target = href(row)}
            {#if target}<Link href={target}>
                {String(context.value)}
              </Link>{:else}{String(context.value)}{/if}
          {:else}
            {String(context.value ?? '')}
          {/if}
        {/snippet}
      </DataTable>
    </div>
    <LoadMore
      hasMore={false}
      loadedCount={rows.length}
      {...count === undefined
        ? {}
        : { totalCount: Math.max(count, rows.length) }}
      countNoun={noun}
      itemLabel={noun}
      onLoadMore={() => undefined}
    />
  </StateGate>
{/if}

<style>
  .results {
    min-inline-size: 0;
  }
</style>

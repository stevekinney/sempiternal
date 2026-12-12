<script lang="ts">
  // A run's History as it was recorded: the event log, or the same events as a timeline. Every event
  // is a row (Workflow tasks included, quiet, with a switch to fold them away), its kind is a neutral
  // badge and only an outcome carries colour. Choosing a row opens its event beside the list, with
  // its raw attributes and the run it leads to; the choice lives in the address (`?event=`) so a
  // link from Now or the workflow chain lands on it. An open run is followed: new events are added
  // as they are recorded, until the run closes, a page of History is missing (a gap) or the follow
  // fails, and the page says which. Reads only: `history.page`, `history.follow`, and the run frame's
  // own `workflow.describe` and `workflow.explain`.
  import { untrack } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import {
    Badge,
    Callout,
    ConnectionIndicator,
    DataTable,
    GroupedList,
    GroupedListItem,
    LoadMore,
    Segment,
    SegmentedControl,
    Text,
    Toggle,
    VisuallyHidden,
  } from '@lostgradient/cinder';
  import type {
    DataTableCellContext,
    DataTableColumn,
    DataTableRow,
  } from '@lostgradient/cinder';
  import { createHistoryResource, getTemporalTransport } from 'temporal-svelte';
  import type {
    HistoryEvent,
    HistoryGap,
    WorkflowExecution,
  } from 'sempiternal-web';
  import Frontier from '../../components/run/frontier.svelte';
  import { getRunContext } from '../../components/run/run-reading.svelte.js';
  import ErrorMessage from '../../components/error-message.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import {
    familyLabel,
    isMark,
    relatedRunOf,
    rowOf,
    summaryText,
    type HistoryRow,
    type SummaryPart,
  } from '../../lib/run/history-events.js';
  import {
    elapsed,
    eventMilliseconds,
    itemsOf,
  } from '../../lib/run/run-derivations.js';
  import { historyLengthOf } from '../../lib/run/run-versioning.js';
  import EventDrawer from './components/event-drawer.svelte';
  import HistoryLoading from './components/history-loading.svelte';
  import { historyColumns } from './lib/history-columns.js';

  const run = getRunContext();
  const transport = getTemporalTransport();
  const host = getTemporalUiHost();

  const reading = $derived(run().reading);
  const data = $derived(reading.result?.data);
  const runState = $derived(run().state);
  const closed = $derived(runState?.phase === 'closed');
  const description = $derived(data?.description);

  const execution = $derived<WorkflowExecution>({
    kind: 'workflow-execution',
    connectionId: host().scope.connectionId,
    namespace: host().scope.namespace ?? '',
    workflowId: run().workflowId,
    runId: run().runId,
  });

  // The page size is the first page: what the placeholder draws and what the log holds on arrival.
  const pageSize = 500;
  const history = createHistoryResource({
    transport,
    readExecution: () => execution,
    pageSize,
  });
  // Activation is a lease, taken without tracking what it reads, so a new page of History does not
  // release it and tear the follow down.
  $effect(() => untrack(() => history.activate()));
  const historyIndex = $derived(history.read.result?.data);
  const events = $derived<readonly HistoryEvent[]>(historyIndex?.events ?? []);

  // An open run is followed once; when the follow ends (the run closed, a gap, an error) the page
  // says so, and does not start another, which a closed stream would answer at once, again and again.
  let followedRun: string | undefined;
  $effect(() => {
    if (historyIndex === undefined || runState === undefined) return;
    untrack(() => {
      if (runState.phase !== 'open' || followedRun === execution.runId) return;
      followedRun = execution.runId;
      void history.connect().catch(() => undefined);
    });
  });
  // A new event can change how the run stands, so the frame's reading is refreshed when one lands.
  let lastEvent: string | undefined;
  $effect(() => {
    const last = events.at(-1)?.eventId;
    untrack(() => {
      if (last === undefined) return;
      if (lastEvent !== undefined && last !== lastEvent)
        void reading.refresh().catch(() => undefined);
      lastEvent = last;
    });
  });

  // The follow ends when the run closes, and the frame's reading is read again so it says so too.
  $effect(() => {
    if (history.connectionState === 'closed')
      untrack(() => void reading.refresh().catch(() => undefined));
  });

  // The address says which lens and which event.
  const lens = $derived(
    host().search.get('lens') === 'timeline' ? 'timeline' : 'log',
  );
  const selectedId = $derived(host().search.get('event') ?? undefined);
  const selectEvent = (id: string | undefined) =>
    host().setSearch({ event: id });
  const chooseLens = (next: string) =>
    host().setSearch({ lens: next === 'timeline' ? 'timeline' : undefined });

  const byId = $derived(new Map(events.map((event) => [event.eventId, event])));
  const zero = $derived.by(() => {
    const start = description?.startTime;
    if (start !== undefined)
      return Number(start.seconds) * 1000 + Math.floor(start.nanos / 1e6);
    const first = events[0];
    return (first === undefined ? undefined : eventMilliseconds(first)) ?? 0;
  });
  const rows = $derived(
    events.map((event) => rowOf(event, zero, eventMilliseconds, byId)),
  );

  // Workflow tasks bracket every piece of work and are most of the log, so they are drawn quiet and
  // can be folded away. A link to one of them shows it.
  let showTasks = $state(true);
  const selected = $derived(
    selectedId === undefined ? undefined : byId.get(selectedId),
  );
  const selectedRow = $derived(
    selected === undefined
      ? undefined
      : rows.find((row) => row.id === selected.eventId),
  );
  $effect(() => {
    if (selectedRow?.family === 'task') untrack(() => (showTasks = true));
  });
  const visible = $derived(
    showTasks ? rows : rows.filter((row) => row.family !== 'task'),
  );

  // A link to an event on a page that is not read yet reads on until it is found: a closed run's
  // next pages, or an open run's follow, which brings the rest.
  let pagesRead = 0;
  $effect(() => {
    const wanted = selectedId;
    const loaded = historyIndex;
    if (wanted === undefined || loaded === undefined || runState === undefined)
      return;
    untrack(() => {
      if (byId.has(wanted) || runState.phase !== 'closed') return;
      if (loaded.cursor !== undefined && pagesRead < 20) {
        pagesRead += 1;
        void history.loadMore().catch(() => undefined);
      }
    });
  });

  const connection = $derived(history.connectionState);
  const gaps = $derived(historyIndex?.gaps ?? []);
  const gap = $derived(connection === 'gap' || gaps.length > 0);
  const hasMore = $derived(
    historyIndex?.cursor !== undefined && !gap && closed,
  );
  const total = $derived(
    description === undefined ? undefined : historyLengthOf(description),
  );
  async function loadMore() {
    await history.loadMore().catch(() => undefined);
  }

  const notFound = $derived(
    selectedId !== undefined &&
      historyIndex !== undefined &&
      selected === undefined &&
      closed &&
      historyIndex.cursor === undefined,
  );

  // What the connection says. The gap stops following, so it says so; a closed run says how long it ran.
  const end = $derived.by(() => {
    const close = description?.closeTime;
    if (close !== undefined)
      return Number(close.seconds) * 1000 + Math.floor(close.nanos / 1e6);
    const last = events.at(-1);
    return last === undefined ? undefined : eventMilliseconds(last);
  });
  const indicator = $derived.by(
    (): {
      status: 'live' | 'closed' | 'out-of-date';
      label: string;
    } => {
      // The connection line says only whether new events arrive. What is missing, and where, is
      // said once, by the callout and by the break in the log.
      // `out-of-date` is Cinder's word for a connection whose retries have stopped with the last data
      // still shown (`connection-indicator.types.ts`), which is what a gap is: the page stopped
      // following and says what it has.
      if (gap && !closed)
        return { status: 'out-of-date', label: 'Not following new events' };
      if (history.connectionError !== undefined)
        return {
          status: 'out-of-date',
          label: 'New events are no longer followed',
        };
      if (closed)
        return {
          status: 'closed',
          label:
            end === undefined
              ? 'Closed'
              : `Closed after ${elapsed(end - zero)}`,
        };
      if (connection === 'closed')
        return { status: 'closed', label: 'The run has closed' };
      return { status: 'live', label: 'Following new events' };
    },
  );

  const countText = $derived(
    lens === 'log' && visible.length !== rows.length
      ? `${visible.length} of ${rows.length} events`
      : `${rows.length} events`,
  );

  // The timeline draws what the log has, as the chart Now draws, with ticks for the events that have
  // no duration.
  const explanation = $derived(
    data?.explain.state === 'read' ? data.explain.explanation : undefined,
  );
  const nowMilliseconds = $derived.by(() => {
    if (closed || runState === undefined) return undefined;
    const last = events.at(-1);
    return Math.max(
      explanation?.workflow.observedAt ?? 0,
      last === undefined ? 0 : (eventMilliseconds(last) ?? 0),
      zero,
    );
  });
  const items = $derived(
    lens === 'timeline' ? itemsOf(events, { zero, nowMilliseconds }) : [],
  );
  const marks = $derived(
    lens === 'timeline'
      ? events.filter(isMark).map((event) => ({
          eventId: event.eventId,
          label: byId.has(event.eventId)
            ? (rows.find((row) => row.id === event.eventId)?.typeLabel ??
              event.type)
            : event.type,
          at: (eventMilliseconds(event) ?? zero) - zero,
        }))
      : [],
  );

  const related = $derived(
    selected === undefined
      ? undefined
      : relatedRunOf(selected, run().workflowId),
  );
  const relatedHref = $derived.by(() => {
    if (related === undefined) return undefined;
    const scope = {
      connectionId: execution.connectionId,
      namespace: execution.namespace,
      workflowId: related.workflowId,
    };
    return related.runId === undefined
      ? resolveLink(host().links, 'workflow-chain', scope)
      : resolveLink(host().links, 'run-now', {
          ...scope,
          runId: related.runId,
        });
  });

  // Phones read the log as a list and wide screens as a table that drops its Kind column where it
  // is tight. The page draws these only once its events are read, after hydration, so the answer
  // is the browser's own at first paint.
  const phone = new MediaQuery('max-width: 639px', false);
  const compact = new MediaQuery('max-width: 1278px', false);
  const columns = $derived<DataTableColumn[]>(
    historyColumns(compact.current).map((column) => ({
      ...column,
      ...(column.key === 'event' && { rowHeader: true, monospace: true }),
      ...(column.key === 'time' && { monospace: true, align: 'end' as const }),
      ...(column.key === 'type' || column.key === 'summary'
        ? { truncate: true }
        : {}),
    })),
  );
  // A page of History that could not be read leaves a break in the log, where the events are, and
  // the break says which are missing; the rows either side of it are not drawn as if they touched.
  type Entry =
    { kind: 'event'; row: HistoryRow } | { kind: 'break'; gap: HistoryGap };
  const entries = $derived.by((): Entry[] => {
    const list: Entry[] = [];
    const pending = [...gaps].sort((a, b) => Number(a.from) - Number(b.from));
    for (const row of visible) {
      while (
        pending[0] !== undefined &&
        Number(pending[0].from) < Number(row.id)
      )
        list.push({ kind: 'break', gap: pending.shift() as HistoryGap });
      list.push({ kind: 'event', row });
    }
    for (const gap of pending) list.push({ kind: 'break', gap });
    return list;
  });
  const tableRows = $derived(
    entries.map((entry) =>
      entry.kind === 'break'
        ? {
            id: `gap-${entry.gap.from}`,
            event: '',
            family: 'gap',
            type: '',
            time: '',
            summary: '',
          }
        : {
            id: entry.row.id,
            event: `#${entry.row.id}`,
            family: entry.row.family,
            type: entry.row.typeLabel,
            time: (entry.row.at / 1000).toFixed(3),
            summary: summaryText(entry.row.summary),
          },
    ),
  );
  const gapById = $derived(
    new Map(gaps.map((part) => [`gap-${part.from}`, part])),
  );
  // A phone's title column is narrow and a clipped type reads as another type, so the word every
  // event of a workflow shares, "execution", is left out of the phone's list.
  const phoneLabel = (label: string) => label.replace(' execution', '');
  const rowById = $derived(new Map(rows.map((row) => [row.id, row])));

  // A link to one event scrolls the log to its row and the event to the reader. The row is drawn a
  // frame or two after the event is known, so the scroll looks for it on each frame until it is there.
  $effect(() => {
    const id = selected?.eventId;
    if (id === undefined || lens !== 'log') return;
    let frame = 0;
    let attempts = 0;
    const scroll = () => {
      const row = document.querySelector<HTMLElement>(
        '[data-run-history] [aria-current="true"]',
      );
      if (row === null) {
        if (++attempts < 60) frame = requestAnimationFrame(scroll);
        return;
      }
      const box = row.getBoundingClientRect();
      if (box.top < 0 || box.bottom > innerHeight)
        row.scrollIntoView({ block: 'center' });
      document
        .getElementById('event-detail')
        ?.scrollIntoView({ block: 'nearest' });
    };
    frame = requestAnimationFrame(scroll);
    return () => cancelAnimationFrame(frame);
  });
</script>

{#snippet missing(part: HistoryGap)}
  Missing: event <code>
    #{part.from}
  </code>{#if part.through !== part.from}{' '}through event
    <code>#{part.through}</code>{/if}
{/snippet}

{#snippet summaryParts(parts: readonly SummaryPart[])}
  {#each parts as part, index (index)}{#if part.code}<code>
        {part.text}
      </code>{:else}{part.text}{/if}{/each}
{/snippet}

{#snippet log()}
  {#if phone.current}
    <GroupedList aria-label={`${visible.length} events`}>
      {#each entries as entry (entry.kind === 'break' ? `gap-${entry.gap.from}` : entry.row.id)}
        {#if entry.kind === 'break'}
          <GroupedListItem data-history-break>
            {#snippet title()}
              <span class="quiet">{@render missing(entry.gap)}</span>
            {/snippet}
          </GroupedListItem>
        {:else}
          {@const row = entry.row}
          <GroupedListItem
            selected={row.id === selectedId}
            chevron
            titleLines={1}
            subtitleLines={1}
            onclick={() =>
              selectEvent(row.id === selectedId ? undefined : row.id)}
          >
            {#snippet lead()}
              <span class="event-number">
                <span class="kind">Event</span><code>#{row.id}</code>
              </span>
            {/snippet}
            {#snippet title()}
              {#if row.outcome !== undefined}
                <Badge size="sm" variant={row.outcome}>
                  {phoneLabel(row.typeLabel)}
                </Badge>
              {:else}
                <span class:quiet={row.family === 'task'}>
                  {phoneLabel(row.typeLabel)}
                </span>
              {/if}
            {/snippet}
            {#snippet subtitle()}
              <span class="summary-line">
                <code>
                  {(row.at / 1000).toFixed(3)} s
                </code>{#if row.summary.length > 0},
                  {@render summaryParts(row.summary)}{/if}
              </span>
            {/snippet}
          </GroupedListItem>
        {/if}
      {/each}
    </GroupedList>
  {:else}
    <!-- The log never stacks: a phone reads the list above. `stackBelow={false}` also keeps Cinder's
         stack rules (hundreds of `:has()` selectors) off this table, where any node added to a
         150-row log, a tooltip or the opened event, costs a second of style recalculation. -->
    <DataTable
      caption={`${visible.length} events`}
      {columns}
      rows={tableRows as unknown as DataTableRow[]}
      density="condensed"
      fit
      stackBelow={false}
      openRowId={selectedId ?? null}
      onRowOpen={(row: DataTableRow) => {
        if (gapById.has(String(row.id))) return;
        selectEvent(String(row.id) === selectedId ? undefined : String(row.id));
      }}
    >
      {#snippet cell(context: DataTableCellContext)}
        {@const id = String((context.row as { id: string }).id)}
        {@const row = rowById.get(id)}
        {@const part = gapById.get(id)}
        {#if part !== undefined}
          <!-- A break in the log: the missing events are named in the Type column, where a row's own type is. -->
          {#if context.column.key === 'event'}
            <VisuallyHidden>Missing events</VisuallyHidden><span
              aria-hidden="true"
            >
              …
            </span>
          {:else if context.column.key === 'type'}
            <span class="quiet" data-history-break>
              {@render missing(part)}
            </span>
          {/if}
        {:else if context.column.key === 'event'}
          <!-- The column's heading says the kind to the eye; the row says it to a screen reader. -->
          <VisuallyHidden>Event</VisuallyHidden><span>
            {String(context.value)}
          </span>
        {:else if context.column.key === 'family'}
          <!-- Kinds are neutral: colour is for outcome, which the Type column carries. -->
          <Badge size="sm" variant="neutral">
            {familyLabel[
              (row?.family ?? 'workflow') as keyof typeof familyLabel
            ]}
          </Badge>
        {:else if context.column.key === 'type'}
          {#if row?.outcome !== undefined}
            <Badge size="sm" variant={row.outcome}>
              {String(context.value)}
            </Badge>
          {:else}
            <span class:quiet={row?.family === 'task'}>
              {String(context.value)}
            </span>
          {/if}
        {:else if context.column.key === 'summary'}
          <span class:quiet={row?.family === 'task'}>
            {@render summaryParts(row?.summary ?? [])}
          </span>
        {:else}
          {String(context.value)}
        {/if}
      {/snippet}
    </DataTable>
  {/if}
{/snippet}

<div data-run-history data-lens={lens}>
  {#if reading.initialError}
    <ReadFailure
      error={reading.initialError}
      heading="The run"
      onretry={() => void reading.refresh().catch(() => undefined)}
    />
  {:else if history.read.initialError && historyIndex === undefined}
    <ReadFailure
      error={history.read.initialError}
      heading="The History"
      onretry={() => void history.read.refresh().catch(() => undefined)}
    />
  {:else if data === undefined || runState === undefined || historyIndex === undefined}
    <HistoryLoading
      rows={Math.min(total ?? 10, pageSize)}
      more={(total ?? 0) > pageSize}
      {lens}
    />
  {:else}
    <div class="page">
      <div class="bar" data-shape-block="bar">
        <SegmentedControl
          id="history-lens"
          label="Show history as"
          labelVisible={false}
          value={lens}
          onValueChange={chooseLens}
        >
          <Segment value="log">Event log</Segment>
          <Segment value="timeline">Timeline</Segment>
        </SegmentedControl>
        {#if lens === 'log'}
          <Toggle
            id="show-tasks"
            label="Workflow tasks"
            bind:checked={showTasks}
          />
        {/if}
        <div class="facts">
          <Text as="span" variant="caption">{countText}</Text>
          <ConnectionIndicator
            status={indicator.status}
            label={indicator.label}
          />
        </div>
      </div>

      {#if gap}
        <Callout variant="warning" title="History has a gap">
          A page of History could not be read.{#if lens === 'timeline'}
            {#each gaps as part (part.from)}{' '}{@render missing(
                part,
              )}.{/each}{/if}
        </Callout>
      {:else if history.connectionError !== undefined}
        <Callout variant="warning" title="New events are no longer followed">
          <ErrorMessage
            message={history.connectionError.message}
            code={history.connectionError.code}
          />
        </Callout>
      {:else if history.paginationError !== undefined}
        <Callout variant="warning" title="Some History could not be read">
          <ErrorMessage
            message={history.paginationError.message}
            code={history.paginationError.code}
          />
        </Callout>
      {:else if historyIndex.truncated}
        <Text variant="caption">
          The page keeps the most recent events it has read.
        </Text>
      {/if}

      {#if notFound}
        <Callout variant="neutral" title="That event is not in this History">
          This run's History has no event <code>#{selectedId}</code>.
        </Callout>
      {/if}

      <div data-shape-block="log">
        {#if lens === 'timeline'}
          <Frontier
            {items}
            asOfMs={nowMilliseconds === undefined
              ? null
              : nowMilliseconds - zero}
            colorBy="outcome"
            region="var(--history-chart-region)"
            {marks}
            onOpenEvent={(id: string) => selectEvent(id)}
          />
        {:else}
          {@render log()}
        {/if}
        {#if hasMore && lens === 'log'}
          <LoadMore
            hasMore
            loadedCount={events.length}
            {...total === undefined ? {} : { totalCount: total }}
            countNoun="events"
            itemLabel="events"
            onLoadMore={loadMore}
          />
        {/if}
      </div>
    </div>
  {/if}

  {#if selected !== undefined && selectedRow !== undefined}
    {#key selected.eventId}
      <EventDrawer
        event={selected}
        row={selectedRow as HistoryRow}
        at={selectedRow.at}
        {related}
        {relatedHref}
        onclose={() => selectEvent(undefined)}
      />
    {/key}
  {/if}
</div>

<style>
  .page {
    display: grid;
    gap: var(--cinder-space-6);
    min-inline-size: 0;
    /* The timeline's room is the page's, not the chart's, so the placeholder and the loaded chart
       hold the same height (the placeholder sets the same two sizes). A run that needs more lanes
       scrolls inside it. */
    --history-chart-region: 16rem;
  }
  /* A touch screen adds a line under the chart (Tap a bar for its name and event), and packs bars
     by the 24px their targets take, so its region is taller by that much. */
  @media (pointer: coarse) {
    .page {
      --history-chart-region: 18rem;
    }
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3) var(--cinder-space-5);
    align-items: center;
  }
  /* The count and the connection are one group at the row's end; on a phone they take a line of their own. */
  .facts {
    display: flex;
    flex: 1 1 14rem;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-5);
    align-items: center;
    justify-content: space-between;
  }
  /* Workflow task events are bookkeeping: present, but quieter than the work they bracket. */
  .quiet {
    color: var(--cinder-text-muted);
  }
  /* An event's number carries its kind: the word over the number in the list's lead column. */
  .event-number {
    display: inline-grid;
    justify-items: start;
    white-space: nowrap;
  }
  .event-number .kind {
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-xs);
    line-height: var(--cinder-leading-snug);
  }
  /* The phone subtitle clamps to one line at word boundaries, so a long first token would drop to the
     hidden second line and leave only an ellipsis; break-all fills the line and cuts the token instead. */
  .summary-line {
    word-break: break-all;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

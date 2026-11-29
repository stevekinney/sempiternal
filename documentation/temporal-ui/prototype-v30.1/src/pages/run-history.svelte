<script lang="ts">
  import { Badge, ConnectionIndicator, DataTable, DescriptionList, GroupedList, GroupedListItem, PayloadInspector, Segment, SegmentedControl, Text, Toggle } from '@lostgradient/cinder';
  import Frontier from '../components/frontier.svelte';
  import RunFrame from '../components/run-frame.svelte';
  import SideDrawer from '../components/side-drawer.svelte';
  import { duration, openAtMs, runs, seconds } from '../sample';
  import { href, relatedRunOf } from '../links';
  import { deepLink, prototype } from '../state.svelte';
  import { compactBelow, historyColumns } from '../history-columns';

  const sample = $derived(runs[prototype.runId]);
  let lens = $state(deepLink.parameters.lens === 'timeline' ? 'timeline' : 'log');
  // A link to one event opens it beside the list; opening a row puts it in the address.
  let openRowId = $state<string | null>(deepLink.parameters.event ?? null);
  function openRow(id: string | null) {
    openRowId = id;
    history.replaceState(null, '', href('run-history', { run: prototype.runId, lens: lens === 'timeline' ? 'timeline' : '', ...(id && { event: id }) }));
  }
  // Workflow tasks bracket every piece of work and fill most of the log, so they are folded away
  // until asked for. A link to one of them shows it.
  let showTasks = $state(sample.events.find((event) => String(event.id) === openRowId)?.family === 'task');
  // While the run is open, its history is what had happened by now; a link to one event shows it either way.
  const open = $derived(prototype.scenario !== 'closed');
  const reached = $derived(open ? openAtMs(sample) : null);
  const readSoFar = $derived(sample.events.filter((event) => reached === null || event.timeMs <= reached || String(event.id) === openRowId));
  const visible = $derived(readSoFar.filter((event) => showTasks || event.family !== 'task'));
  // A worker's identity is long and repeats on every task; the row keeps its end, the drawer the whole.
  const shorten = (text: string) => text.replace(/(worker@lab)-[0-9a-f]{20,}([0-9a-f]{4})/g, '$1-…$2');
  const rows = $derived(visible.map((event) => ({ id: String(event.id), event: `#${event.id}`, family: event.family, type: event.type, time: seconds(event.timeMs).replace(' s', ''), summary: shorten(event.summary) })));
  // Each family keeps the color it has in the timeline lens; the outcome of a closing event overrides it.
  const families: Record<string, { label: string; tone: 'info' | 'warning' | 'success' | 'neutral' | 'accent' }> = {
    workflow: { label: 'Workflow', tone: 'neutral' },
    activity: { label: 'Activity', tone: 'info' },
    timer: { label: 'Timer', tone: 'warning' },
    child: { label: 'Child', tone: 'success' },
    message: { label: 'Message', tone: 'accent' },
    sdk: { label: 'SDK', tone: 'neutral' },
  };
  const outcome = (type: string) => (/failed|timed out/i.test(type) ? 'danger' : /canceled|terminated/i.test(type) ? 'warning' : /execution completed/i.test(type) ? 'success' : null);
  const selected = $derived(openRowId ? sample.events.find((event) => String(event.id) === openRowId) : undefined);
  const related = $derived(selected ? relatedRunOf(selected.attributes, sample.workflowId) : undefined);
  // Signals and markers have no duration, so the timeline draws them as ticks.
  const marks = $derived(readSoFar.filter((event) => event.family === 'message' || event.typeCode === 25).map((event) => ({ eventId: event.id, label: event.type, at: event.timeMs })));
  let phone = $state(false);
  let compact = $state(false);
  $effect(() => {
    const media = matchMedia('(max-width: 639px)');
    const narrow = matchMedia(`(max-width: ${compactBelow}px)`);
    const sync = () => {
      phone = media.matches;
      compact = narrow.matches;
    };
    sync();
    media.addEventListener('change', sync);
    narrow.addEventListener('change', sync);
    return () => {
      media.removeEventListener('change', sync);
      narrow.removeEventListener('change', sync);
    };
  });
  // A link to one event scrolls the log to its row.
  $effect(() => {
    if (!deepLink.parameters.event || lens !== 'log') return;
    requestAnimationFrame(() => document.querySelector('main [aria-current="true"]')?.scrollIntoView({ block: 'center' }));
  });
</script>

{#snippet summaryText(text: string)}
  {#each text.split(/(worker@lab-…[0-9a-f]{4})/) as part, index (index)}{#if index % 2 === 1}<code>{part}</code>{:else}{part}{/if}{/each}
{/snippet}

<RunFrame tab="run-history">
  <div class="bar">
    <SegmentedControl id="history-lens" label="Show history as" labelVisible={false} value={lens} onValueChange={(next: string) => { lens = next; openRow(openRowId); }}>
      <Segment value="log">Event log</Segment>
      <Segment value="timeline">Timeline</Segment>
    </SegmentedControl>
    {#if lens === 'log'}<Toggle id="show-tasks" label="Workflow tasks" bind:checked={showTasks} />{/if}
    <div class="facts">
      <Text as="span" variant="caption">{lens === 'log' ? `${visible.length} of ${readSoFar.length} events` : `${readSoFar.length} events`}</Text>
      <ConnectionIndicator status={open ? 'live' : 'closed'} label={open ? 'Following new events' : `Closed after ${duration(sample.endMs)}`} />
    </div>
  </div>

  {#if lens === 'timeline'}
    <Frontier {sample} asOfMs={reached} colorBy="outcome" {marks} onOpenEvent={(id: number) => openRow(String(id))} />
  {:else if phone}
    <GroupedList aria-label={`${visible.length} events`}>
      {#each rows as row (row.id)}
        {@const tone = outcome(row.type)}
        <GroupedListItem selected={row.id === openRowId} chevron titleLines={1} subtitleLines={1} onclick={() => openRow(openRowId === row.id ? null : row.id)}>
          {#snippet title()}<span class="row-title"><code>{row.event}</code> {#if tone}<Badge size="sm" variant={tone}>{row.type}</Badge>{:else}<span class:quiet={row.family === 'task'}>{row.type}</span>{/if}</span>{/snippet}
          {#snippet subtitle()}<code>{row.time} s</code>{#if row.summary}, {@render summaryText(row.summary)}{/if}{/snippet}
        </GroupedListItem>
      {/each}
    </GroupedList>
  {:else}
    {#snippet cell(context: { row: Record<string, string>; column: { key: string }; value: unknown })}
      {@const value = String(context.value)}
      {#if context.column.key === 'family'}
        <Badge size="sm" variant={families[value]?.tone ?? 'neutral'}>{families[value]?.label ?? 'Task'}</Badge>
      {:else if context.column.key === 'type'}
        {@const tone = outcome(value)}
        {#if tone}
          <Badge size="sm" variant={tone}>{value}</Badge>
        {:else}
          <span class:quiet={context.row.family === 'task'}>{value}</span>
        {/if}
      {:else if context.column.key === 'summary'}
        <span class:quiet={context.row.family === 'task'}>{@render summaryText(value)}</span>
      {:else}
        {value}
      {/if}
    {/snippet}
    <DataTable
      caption={`${visible.length} events`}
      columns={historyColumns(compact).map((column) => ({ ...column, ...(column.key === 'event' && { rowHeader: true, monospace: true }), ...(column.key === 'time' && { monospace: true, align: 'end' as const }), ...(column.key === 'type' || column.key === 'summary' ? { truncate: true } : {}) }))}
      {rows}
      {cell}
      density="condensed"
      fit
      {openRowId}
      onRowOpen={(row: { id: string }) => openRow(openRowId === row.id ? null : row.id)}
    />
  {/if}

  {#if selected}
    <SideDrawer open={true} label={`Event ${selected.id}`} onclose={() => openRow(null)}>
      {#snippet title()}<code>#{selected.id}</code> {selected.type}{/snippet}
      <DescriptionList
        items={[
          { term: 'Time', definition: `+${seconds(selected.timeMs)}` },
          { term: 'Summary', definition: shorten(selected.summary) },
          ...(related ? [{ term: related.workflowId === sample.workflowId ? 'Continued as' : selected.family === 'child' ? 'Child workflow' : 'Other workflow', definition: related.workflowId === sample.workflowId && related.runId ? `Run …${related.runId.slice(-6)}` : related.workflowId, href: related.href }] : []),
        ]}
        stack
      />
      <PayloadInspector value={selected.attributes} label="Raw event" initialDepth={2} />
    </SideDrawer>
  {/if}
</RunFrame>

<style>
  /* Workflow task events are bookkeeping: present, but quieter than the work they bracket. */
  .quiet { color: var(--cinder-text-muted); }
  .bar { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3) var(--cinder-space-5); align-items: center; }
  /* The count and the connection are one group at the row's end; on a phone they take a line of their own. */
  .facts { display: flex; flex: 1 1 14rem; flex-wrap: wrap; gap: var(--cinder-space-2) var(--cinder-space-5); align-items: center; justify-content: space-between; }
  .row-title code { font-family: var(--cinder-font-mono); }
  code { font-family: var(--cinder-font-mono); }
</style>

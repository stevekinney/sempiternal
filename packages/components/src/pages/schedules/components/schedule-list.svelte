<script lang="ts">
  // The schedules of a namespace, each linking to its own page. The list reads `schedule.list`
  // once, and every column comes from that answer: no read per schedule. Creating a schedule is not
  // here, because the design draws no form for it.
  import { Callout, Link, PageHeader, Text } from '@lostgradient/cinder';
  import { untrack, type Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import ErrorMessage from '../../../components/error-message.svelte';
  import FitTable from '../../../components/fit-table.svelte';
  import ReadFailure from '../../../components/read-failure.svelte';
  import StateGate from '../../../components/state-gate.svelte';
  import StatusBadge from '../../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { resolveLink } from '../../../host/links.js';
  import { scopeKeyOf } from '../../../resources/scope-key.js';
  import { listedFacts, utcStamp } from '../lib/schedule-facts.js';
  import { listSchedules, type ScheduleSummary } from '../operations.js';
  import { createPagedList } from '../resources/paged-list.svelte.js';

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const namespace = $derived(host().scope.namespace);

  const list = createPagedList<ScheduleSummary>({
    operationId: listSchedules.descriptor.id,
    transport,
    readPage: (current, cursor, signal) =>
      current.execute(
        listSchedules,
        {
          namespace: host().scope.namespace ?? '',
          ...(cursor === undefined ? {} : { cursor }),
        },
        { signal },
      ),
  });
  $effect(() => {
    scopeKeyOf(transport(), host().scope);
    if (namespace === undefined) return;
    untrack(() => void list.load());
    return () => list.dispose();
  });

  const rows = $derived(
    list.entries.map((entry) => {
      const facts = listedFacts(entry);
      return {
        id: entry.scheduleId,
        scheduleId: entry.scheduleId,
        scheduleIdHref:
          namespace === undefined
            ? undefined
            : resolveLink(host().links, 'schedules', {
                connectionId: host().scope.connectionId,
                namespace,
                scheduleId: entry.scheduleId,
              }),
        when: facts.when,
        state: facts.state,
        lastResult: facts.lastResult,
        nextAt: facts.nextAt,
      };
    }),
  );
  const loadingList = $derived(
    list.status === 'idle' ||
      (list.status === 'loading' && list.entries.length === 0),
  );
  const gateState = $derived(
    loadingList ? 'loading' : rows.length === 0 ? 'empty' : 'loaded',
  );
  /** The schedule a delete just removed, named by the link back from its page, while the list no longer holds it. */
  const deleted = $derived.by(() => {
    const id = host().search.get('deleted');
    return id === null ||
      id === '' ||
      list.entries.some((e) => e.scheduleId === id)
      ? undefined
      : id;
  });
</script>

<PageHeader
  headingLevel={1}
  title="Schedules"
  description="What starts runs on a calendar. Times are UTC."
/>

{#if deleted !== undefined && list.status === 'ready'}
  <Text variant="caption" as="p" data-schedule-deleted-note>
    Deleted <code>{deleted}</code>. Temporal no longer lists it, and the runs it
    started keep going.
  </Text>
{/if}

{#if list.status === 'failed' && list.entries.length === 0 && list.error}
  <ReadFailure
    error={list.error}
    heading="Schedules"
    onretry={() => void list.load()}
  />
{:else}
  {#if list.status === 'failed' && list.error}
    <Callout variant="warning" title="The schedule list stopped partway">
      <ErrorMessage message={list.error.message} code={list.error.code}>
        The schedules below are the ones read before it stopped, so the list may
        be incomplete.
      </ErrorMessage>
    </Callout>
  {/if}
  {#if list.truncated}
    <Callout variant="warning" title="Only the first schedules are shown">
      Temporal kept returning more pages, so this page stopped after
      {list.pagesRead} of them.
    </Callout>
  {/if}
  <StateGate
    state={gateState}
    noun="schedules"
    shape={{
      kind: 'table',
      labels: ['Schedule', 'When', 'State', 'Last result', 'Next'],
      sizings: ['fill', 'content', 'content', 'content', 'content'],
      contentWidths: [140, 195, 49, 69, 114],
      // A stacked row's title is the id with the kind above it.
      cellHeights: [41, undefined, undefined, undefined, undefined],
      rows: 3,
      row: [37, 160],
      // Measured from the loaded table every 2px of column from 640px to 1010px (the widest the
      // column gets). The columns that hold their content are constant, and the schedule id takes
      // the rest. The three ids of the stubbed list stop wrapping at 654, 668 and 682px of column
      // (a row is 19.5px taller until then); a list whose ids are longer or shorter wraps at other
      // widths, so the rows' height is the named exception for such a list.
      fit: {
        columns: [
          undefined,
          [[640, 219.41]],
          [[640, 73.3]],
          [[640, 92.53]],
          [[640, 142.23]],
        ],
        rows: [
          [
            [640, 56.03],
            [680, 56.03],
            [682, 36.52],
          ],
          [
            [640, 56.03],
            [652, 56.03],
            [654, 36.52],
          ],
          [
            [640, 55.03],
            [666, 55.03],
            [668, 35.52],
          ],
        ],
      },
    }}
    empty={{
      title: 'No schedules yet',
      description:
        'A schedule starts a workflow on a calendar or an interval. Create one with the Temporal CLI or an SDK.',
      icon: emptyIcon as Snippet,
    }}
  >
    <FitTable
      caption="Schedules"
      columns={[
        {
          key: 'scheduleId',
          label: 'Schedule',
          rowHeader: true,
          monospace: true,
          sizing: 'fill',
        },
        { key: 'when', label: 'When', custom: true, sizing: 'content' },
        { key: 'state', label: 'State', custom: true, sizing: 'content' },
        {
          key: 'lastResult',
          label: 'Last result',
          custom: true,
          sizing: 'content',
        },
        { key: 'nextAt', label: 'Next', custom: true, sizing: 'content' },
      ]}
      {rows}
    >
      {#snippet cell({ row, key })}
        {#if key === 'when'}{String(row.when)}
        {:else if key === 'state'}<StatusBadge
            word={String(row.state)}
            tone={row.state === 'Failing' ? 'danger' : undefined}
          />
        {:else if key === 'lastResult'}
          {#if row.lastResult}<StatusBadge
              word={String(row.lastResult)}
            />{:else}<span class="muted">None yet</span>{/if}
        {:else if key === 'nextAt'}
          {#if row.state === 'Paused'}<span class="muted">
              Not while paused
            </span>
          {:else if typeof row.nextAt === 'number'}{utcStamp(row.nextAt, false)}
          {:else}<span class="muted">Not reported</span>{/if}
        {/if}
      {/snippet}
    </FitTable>
  </StateGate>
{/if}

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
    <circle cx="12" cy="12" r="9" />
    <path d="M12 7v5l3 2" />
  </svg>
{/snippet}

<style>
  .muted {
    color: var(--cinder-text-muted);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

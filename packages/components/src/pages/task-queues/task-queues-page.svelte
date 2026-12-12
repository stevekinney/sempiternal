<script lang="ts">
  // The queues the worker registry names, one row for each queue and task type, stuck first. A
  // server cannot list every queue, so the page says so once under the heading; a queue no worker
  // has polled is reached by its address, from a run, or from a worker.
  import { Link, PageHeader, Text, VisuallyHidden } from '@lostgradient/cinder';
  import { untrack, type Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import FitTable from '../../components/fit-table.svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import StatusBadge from '../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { scopeKeyOf } from '../../resources/scope-key.js';
  import { absent, taskTypeWord } from '../task-queue/lib/queue-facts.js';
  import { createQueueRows } from './resources/queue-rows.svelte.js';

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const namespace = $derived(host().scope.namespace);
  const inventory = createQueueRows({ transport, scope: () => host().scope });
  $effect(() => {
    scopeKeyOf(transport(), host().scope);
    if (namespace === undefined) return;
    untrack(() => void inventory.load());
    return () => inventory.dispose();
  });

  const rows = $derived(
    inventory.rows.map((row) => ({
      id: row.id,
      name: row.taskQueue,
      nameHref: resolveLink(host().links, 'task-queue', {
        connectionId: host().scope.connectionId,
        namespace: namespace ?? '',
        taskQueue: row.taskQueue,
        taskType: row.taskType,
      }),
      type: taskTypeWord[row.taskType],
      status: row.status,
      backlog:
        row.backlog === absent
          ? 'Not reported'
          : row.backlog === '0'
            ? 'None'
            : `${row.backlog} waiting`,
      oldest: row.oldest === absent ? 'Not reported' : row.oldest,
      pollers:
        row.pollers === undefined
          ? 'Not read'
          : row.pollers === 0
            ? 'None'
            : `${row.pollers} ${row.pollers === 1 ? 'worker' : 'workers'}`,
    })),
  );
  const loading = $derived(
    inventory.status === 'idle' || inventory.status === 'loading',
  );
  const gateState = $derived(
    loading ? 'loading' : rows.length === 0 ? 'empty' : 'loaded',
  );
  const tone = {
    Stuck: 'danger',
    Backlog: 'warning',
    'No backlog': 'success',
    'Not reported': 'neutral',
  } as const;
</script>

<PageHeader
  headingLevel={1}
  title="Task queues"
  description="Queues that workers name, stuck first. A server cannot list every queue."
/>

{#if inventory.status === 'failed' && inventory.error}
  <ReadFailure
    error={inventory.error}
    heading="The task queues"
    onretry={() => void inventory.load()}
  />
{:else}
  <StateGate
    state={gateState}
    noun="task queues"
    shape={{
      kind: 'table',
      labels: [
        'Task queue',
        'Type',
        'Status',
        'Backlog',
        'Oldest task',
        'Polled by',
      ],
      rows: 3,
      row: [47, 197],
    }}
    empty={{
      title: 'No task queues yet',
      description: 'A queue appears once a worker polls it.',
      icon: emptyIcon as Snippet,
    }}
  >
    <FitTable
      caption="Task queues"
      columns={[
        {
          key: 'name',
          label: 'Task queue',
          rowHeader: true,
          custom: true,
          identifier: true,
        },
        { key: 'type', label: 'Type' },
        { key: 'status', label: 'Status', custom: true },
        { key: 'backlog', label: 'Backlog', custom: true },
        { key: 'oldest', label: 'Oldest task', custom: true },
        { key: 'pollers', label: 'Polled by' },
      ]}
      {rows}
    >
      {#snippet cell({ row, key, value })}
        {#if key === 'name'}{#if row.nameHref}<span class="queue-link">
              <Link href={String(row.nameHref)}>
                <code>{String(value)}</code><VisuallyHidden>
                  ({String(row.type)})
                </VisuallyHidden>
              </Link>
            </span>{:else}<code>
              {String(value)}
            </code>{/if}{:else if key === 'status'}<StatusBadge
            word={String(value)}
            tone={tone[row.status as keyof typeof tone]}
          />{:else if String(value) === 'Not reported'}<span class="muted">
            Not reported
          </span>{:else}{String(value)}{/if}
      {/snippet}
    </FitTable>
    <Text variant="caption" as="p" data-queue-list-note>
      Backlog is approximate, as the server reports it.{#if inventory.more}{' '}The
        registry names more queues than this page reads.{/if}
    </Text>
  </StateGate>
{/if}

{#snippet emptyIcon()}
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <path d="M4 6h16M4 12h16M4 18h16" />
  </svg>
{/snippet}

<style>
  .queue-link {
    display: contents;
  }
  @container cinder-table (min-width: 40rem) {
    .queue-link {
      display: inline-block;
      max-inline-size: 100%;
      padding: var(--cinder-ring-width);
    }
  }
  code {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
  .muted {
    color: var(--cinder-text-muted);
  }
</style>

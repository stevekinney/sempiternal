<script lang="ts">
  // The workers the registry lists, heartbeat-stopped first. The list reads `worker.list`, then
  // `worker.describe` for each worker, because the heartbeat, the slots and the CPU and memory are
  // in the description only. Whatever a worker did not report says so once, in words.
  import {
    Badge,
    Callout,
    Link,
    Meter,
    PageHeader,
    Text,
  } from '@lostgradient/cinder';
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
  import type { Slots } from '../../../lib/worker-facts.js';
  import { percent } from '../../task-queue/lib/telemetry.js';
  import { reportsCapacity, type WorkerRow } from '../lib/worker-rows.js';
  import { createWorkerInventory } from '../resources/worker-inventory.svelte.js';

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const namespace = $derived(host().scope.namespace);

  const inventory = createWorkerInventory({
    transport,
    namespace: () => host().scope.namespace,
  });
  $effect(() => {
    scopeKeyOf(transport(), host().scope);
    if (namespace === undefined) return;
    untrack(() => void inventory.load());
    return () => inventory.dispose();
  });

  const link = <Id extends 'workers' | 'task-queue' | 'deployments'>(
    id: Id,
    parameters: Record<string, string>,
  ) =>
    resolveLink(host().links, id, {
      connectionId: host().scope.connectionId,
      namespace: namespace ?? '',
      ...parameters,
    } as never);

  const rows = $derived(
    inventory.rows.map((row) => ({
      ...row,
      keyHref: link('workers', { workerInstanceKey: row.key }),
      buildHref:
        row.build === undefined || row.deployment === undefined
          ? undefined
          : link('deployments', {
              deploymentName: row.deployment,
              buildId: row.build,
            }),
      queueHref: link('task-queue', {
        taskQueue: row.taskQueue,
        taskType: 'workflow',
      }),
      capacity: reportsCapacity(row),
    })),
  );
  const loadingList = $derived(
    inventory.status === 'idle' || inventory.status === 'loading',
  );
  const gateState = $derived(
    loadingList ? 'loading' : rows.length === 0 ? 'empty' : 'loaded',
  );
  const noRegistry = $derived(
    inventory.error?.code === 'UNSUPPORTED' ||
      inventory.error?.code === 'DISABLED',
  );
</script>

{#snippet slotCell(slots: Slots | undefined, label: string)}
  {#if slots}
    <span class="slot">
      <Text variant="caption" as="span">
        {slots.used} of {slots.used + slots.available}
      </Text>
      <Meter
        size="sm"
        value={slots.used}
        max={Math.max(1, slots.used + slots.available)}
        verdict={slots.available === 0
          ? { level: 'high', label: 'Full' }
          : undefined}
        ariaLabel={label}
      />
    </span>
  {:else}<span class="muted">Not reported</span>{/if}
{/snippet}

<PageHeader
  headingLevel={1}
  title="Workers"
  description="From the worker registry, heartbeat-stopped first. To judge a whole queue, open it and diagnose it."
/>

{#if inventory.status === 'failed' && inventory.error}
  {#if noRegistry}
    <div data-worker-registry="absent">
      <Callout variant="neutral" title="This server has no worker registry">
        <ErrorMessage
          message="Temporal lists workers only when its worker registry is on, and this server does not offer it."
          code={inventory.error.code}
        >
          Workers still poll their task queues. Open a task queue to see who
          polls it.
        </ErrorMessage>
      </Callout>
    </div>
  {:else}
    <ReadFailure
      error={inventory.error}
      heading="The workers"
      onretry={() => void inventory.load()}
    />
  {/if}
{:else}
  {#if inventory.truncated}
    <Callout variant="warning" title="Only the first workers are shown">
      The registry lists more workers than this page reads, so the first
      {rows.length} are here and heartbeat-stopped workers beyond them are not.
    </Callout>
  {/if}
  <StateGate
    state={gateState}
    noun="workers"
    shape={{
      kind: 'table',
      labels: [
        'Worker',
        'Status',
        'Build',
        'Polls',
        'Workflow slots',
        'Activity slots',
        'CPU and memory',
      ],
      tabletLabels: ['Build', 'CPU and memory'],
      // The shares the loaded columns settle at, at 1280 (seven) and at 768 (five).
      widths: ['16.3%', '20.4%', '12.7%', '7.5%', '13.7%', '13.2%', '16.2%'],
      tabletWidths: ['23%', '28.9%', '10.1%', '19.4%', '18.6%'],
      // Where the loaded rows wrap differently as the column narrows (measured every 20px across
      // 360 to 1400px, with a mouse and a touch): the stacked cards lose a line from 458px, and the
      // table's columns hold their content's width until 775px, then widen from 805px.
      bands: {
        stackedRoomy: {
          row: 291.33,
          touch: 340.33,
          touchWide: { row: 356.67, note: 18 },
        },
        snug: {
          row: 75.67,
          widths: ['122px', '135px', '100px', '74px', '109px', '104px', 'auto'],
        },
        mid: {
          row: 69.67,
          widths: ['126px', '149px', '100px', '73px', '109px', '104px', 'auto'],
        },
      },
      rows: 3,
      row: [63.67, 297.33, 346.33],
      note: [18, 36],
      cellHeights: [64, 41, undefined, undefined, undefined, undefined, 41],
      touchCellHeights: [64, 41, 45, 44, undefined, undefined, 41],
    }}
    empty={{
      title: 'No workers registered',
      description:
        'A worker appears here once it starts polling this namespace.',
      icon: emptyIcon as Snippet,
    }}
  >
    <FitTable
      caption="Workers"
      columns={[
        {
          key: 'key',
          label: 'Worker',
          rowHeader: true,
          custom: true,
          identifier: true,
          sizing: 'fill',
        },
        { key: 'state', label: 'Status', custom: true, sizing: 'fill' },
        { key: 'build', label: 'Build', custom: true, tablet: true },
        { key: 'queue', label: 'Polls', custom: true, sizing: 'content' },
        { key: 'workflow', label: 'Workflow slots', custom: true },
        { key: 'activity', label: 'Activity slots', custom: true },
        {
          key: 'resources',
          label: 'CPU and memory',
          custom: true,
          tablet: true,
        },
      ]}
      {rows}
    >
      {#snippet cell({ row, key })}
        {@const worker = row as unknown as WorkerRow & {
          keyHref: string | undefined;
          buildHref: string | undefined;
          queueHref: string | undefined;
          capacity: boolean;
        }}
        {#if key === 'key'}
          <span class="stack">
            {#if worker.keyHref}<Link href={worker.keyHref}>
                <code>{worker.key}</code>
              </Link>{:else}<code>{worker.key}</code>{/if}
            <span class="muted">{worker.identity}</span>
          </span>
        {:else if key === 'state'}
          <span class="stack">
            <StatusBadge
              word={worker.state}
              tone={worker.state === 'Running' ? 'success' : undefined}
            />
            {#if worker.heartbeatAgo !== undefined}<span class="muted">
                Last heartbeat {worker.heartbeatAgo}
              </span>{/if}
          </span>
        {:else if key === 'build'}
          {#if worker.build === undefined}<span class="muted">
              Not reported
            </span>{:else if worker.buildHref}<Link href={worker.buildHref}>
              <Badge size="sm" monospace>{worker.build}</Badge>
            </Link>{:else}<Badge size="sm" monospace>{worker.build}</Badge>{/if}
        {:else if key === 'queue'}
          {#if worker.queueHref}<Link href={worker.queueHref}>
              <code>{worker.taskQueue}</code>
            </Link>{:else}<code>{worker.taskQueue}</code>{/if}
        {:else if key === 'workflow'}
          {@render slotCell(
            worker.capacity ? worker.workflow : undefined,
            `Workflow slots in use on ${worker.key}`,
          )}
        {:else if key === 'activity'}
          {#if worker.capacity && worker.activity}{@render slotCell(
              worker.activity,
              `Activity slots in use on ${worker.key}`,
            )}{:else}<span class="muted" aria-label="Not reported">—</span>{/if}
        {:else if key === 'resources'}
          {#if worker.capacity && (worker.cpu !== undefined || worker.memory !== undefined)}
            <span class="stack">
              <span>
                {worker.cpu === undefined
                  ? 'CPU not reported'
                  : `CPU ${percent(worker.cpu)}`}
              </span>
              <span class="muted">
                {worker.memory === undefined
                  ? 'Memory not reported'
                  : `Memory ${percent(worker.memory)}`}
              </span>
            </span>
          {:else}<span class="muted" aria-label="Not reported">—</span>{/if}
        {/if}
      {/snippet}
    </FitTable>
    <Text variant="caption" as="p">
      Slots<span class="resources">, CPU and memory</span> are from each worker's
      last heartbeat, not the whole fleet.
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
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <circle cx="12" cy="8" r="3" />
    <path d="M5 20a7 7 0 0 1 14 0" />
  </svg>
{/snippet}

<style>
  .stack {
    display: grid;
    gap: var(--cinder-space-1);
  }
  .slot {
    display: grid;
    gap: var(--cinder-space-1);
    min-inline-size: 5rem;
  }
  .muted {
    color: var(--cinder-text-muted);
    font-size: 0.9em;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  /* The table drops its CPU and memory column from 640px to 899px of screen while it is still a
     table, which is from 672px, where the column is 640px wide (below 900px the column is the
     screen less 32px), so the note stops naming it. */
  @media (min-width: 672px) and (max-width: 899px) {
    .resources {
      display: none;
    }
  }
</style>

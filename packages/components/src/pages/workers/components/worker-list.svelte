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
  import IdentityLine from '../../../components/identity-line.svelte';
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
      tabletWide: true,
      // The stacked cards' loaded heights, for a mouse and for a touch, which the placeholder holds:
      // a card loses a line from 458px. They were measured from the loaded page once; no spec
      // sweeps the widths again, so a change to the card's content is checked by looking at it.
      bands: {
        stackedRoomy: {
          row: 291.33,
          touch: 340.33,
          touchWide: { row: 356.67, note: 18 },
        },
      },
      // The table form, measured once from the loaded table. The seven columns are a
      // table from 790px of column (1100px of screen: below it the table is the five of the tablet's,
      // which has no room for seven), and the five are a table from 640px to 1099px of screen, up to
      // 866px of column on a tablet. The last column takes what the others leave. The rows' height
      // changes where the Identity label stops wrapping over its identity (the first column is
      // wider than the first row's room until 846px of column).
      fit: {
        columns: [
          [
            [790, 133.44],
            [846, 168.22],
            [1010, 203.92],
          ],
          [
            [790, 141.2],
            [846, 162.28],
            [1010, 196.72],
          ],
          [
            [790, 100.23],
            [846, 100.27],
            [1010, 121.55],
          ],
          [[790, 73.31]],
          [
            [790, 109.2],
            [846, 109.23],
            [1010, 132.42],
          ],
          [
            [790, 104],
            [846, 104.03],
            [1010, 126.11],
          ],
          undefined,
        ],
        rows: [
          [
            [790, 75.89],
            [844, 75.89],
            [846, 58.34],
          ],
          [
            [790, 75.89],
            [794, 75.89],
            [796, 75.59],
            [808, 75.59],
            [810, 66.5],
          ],
          [
            [790, 74.89],
            [794, 74.89],
            [796, 74.59],
            [808, 74.59],
            [810, 65.5],
          ],
        ],
        tablet: {
          columns: [
            [
              [640, 175.3],
              [866, 245.22],
            ],
            [
              [640, 169.11],
              [866, 236.56],
            ],
            [[640, 73.31]],
            [
              [640, 113.83],
              [866, 159.23],
            ],
            undefined,
          ],
          rows: [[[640, 58.34]], [[640, 66.5]], [[640, 65.5]]],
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
        { key: 'build', label: 'Build', custom: true, tablet: 'wide' },
        { key: 'queue', label: 'Polls', custom: true, sizing: 'content' },
        { key: 'workflow', label: 'Workflow slots', custom: true },
        { key: 'activity', label: 'Activity slots', custom: true },
        {
          key: 'resources',
          label: 'CPU and memory',
          custom: true,
          tablet: 'wide',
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
            <IdentityLine identity={worker.identity} />
          </span>
        {:else if key === 'state'}
          <span class="stack phrases">
            <StatusBadge
              word={worker.state}
              tone={worker.state === 'Running' ? 'success' : undefined}
            />
            {#if worker.heartbeatAgo !== undefined}<span class="muted">
                <span class="whole">Last heartbeat</span>
                <span class="whole">{worker.heartbeatAgo}</span>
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
            <span class="stack phrases">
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
  /* A stacked card says a meter's row apart from the row under it: the bar closes one row and the next
     row's label and value start a row's pitch below it, as two single lines do. */
  @container cinder-table not (min-width: 640px) {
    .slot {
      padding-block-end: var(--cinder-space-2);
    }
    /* A card's value has the room of a line, so a worker's state and its heartbeat, and its CPU and
       its memory, share one line where they fit. The second phrase moves to its own line whole when
       it does not, and the label stays on the first. A table's column is narrow, so there they
       stand one over the other. */
    .phrases {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      column-gap: var(--cinder-space-2);
      row-gap: var(--cinder-space-1);
    }
  }
  /* The heartbeat is two phrases that each stay whole, so the line breaks between `Last heartbeat` and
     `3 min ago` and never inside the age, which would leave `ago` alone on a second line. */
  .whole {
    white-space: nowrap;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  /* The table drops its CPU and memory column up to 1099px of screen while it is still a table, which
     is from 672px to 899px (the column is the screen less 32px, and a table from 640px of it) and from
     950px to 1099px (the sidebar takes 310px, and a table from 640px of what is left), so the note stops
     naming it. Between them, at 900px to 949px, the list is stacked and keeps every field. */
  @media (min-width: 672px) and (max-width: 899px),
    (min-width: 950px) and (max-width: 1099px) {
    .resources {
      display: none;
    }
  }
</style>

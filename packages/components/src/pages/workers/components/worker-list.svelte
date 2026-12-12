<script lang="ts">
  // The workers the registry lists, heartbeat-stopped first. The list reads `worker.list`, then
  // `worker.describe` for each worker, because the heartbeat, the slots and the CPU and memory are
  // in the description only. Whatever a worker did not report says so once, in words.
  import {
    Badge,
    Button,
    Callout,
    Link,
    Meter,
    PageHeader,
    Text,
  } from '@lostgradient/cinder';
  import { untrack, type Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import WorkerTitle from '../../../components/worker-title.svelte';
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
    {@const total = slots.used + slots.available}
    {@const count = `${slots.used} of ${total}`}
    {@const none = total === 0}
    {@const full = !none && slots.available === 0}
    <!-- A full slot says so with a badge after its count, so the value is a line over its bar like
         any other slot's. The bar is red by the meter's own reading: fewer slots in use is better
         (`optimum` 0), and a full slot is past its high mark. Only a full slot sets the marks, and
         its fill covers the whole track, so no other bar draws the threshold bands. -->
    <span class="slot">
      <span class="count">
        {none ? 'No slots' : count}{#if full}<StatusBadge
            word="Full"
            tone="danger"
          />{/if}
      </span>
      <Meter
        size="sm"
        value={slots.used}
        max={Math.max(1, total)}
        optimum={full ? 0 : undefined}
        high={full ? Math.max(0, total - 1) : undefined}
        ariaValueText={none ? 'No slots' : full ? `${count}, full` : undefined}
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
  {#if inventory.hasMore && inventory.moreError === undefined && !inventory.loadingMore}
    <Callout variant="warning" title="Only some of the workers are shown">
      The registry lists more workers than are loaded, so the first {rows.length}
      are here and heartbeat-stopped workers beyond them are not. Load more to continue.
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
        'Resources',
      ],
      tabletLabels: ['Build', 'Resources'],
      tabletWide: true,
      // Measured from the loaded list on 2026-11-30, after a card's fields came to stand in bands
      // (28px under a mouse, 40px under a finger) with the worker's key and identity as two of
      // them; the touch heights then gained 2px for each of the card's eight fields when the band
      // under a finger became 42px. Each height is the mean of the three loaded rows, so the placeholder's rows add up to
      // the loaded list. A card is the same height at every width it is a card, beside the sidebar
      // too. No spec sweeps the widths again, so a change to the card's content is checked by
      // looking at it.
      bands: {
        stackedRoomy: {
          row: 286.67,
          touch: 388.67,
          touchWide: { row: 388.67, note: 18 },
        },
      },
      // The table form. The seven columns are a table from 790px of column (1100px of screen: below
      // it the table is the five of the tablet's, which has no room for seven), and the five are a
      // table from 640px to 1099px of screen, up to 866px of column on a tablet. The last column
      // takes what the others leave. A row is about 2px taller until its Status column holds the
      // heartbeat on one line, from 793px to 853px of column by row.
      fit: {
        columns: [
          [
            [790, 123.11],
            [854, 123.3],
            [1010, 147.94],
          ],
          [
            [790, 147.89],
            [868, 165.41],
            [1010, 194.97],
          ],
          [
            [790, 100.23],
            [854, 100.38],
            [1010, 120.44],
          ],
          [[790, 73.31]],
          [
            [790, 109.2],
            [854, 109.36],
            [1010, 131.22],
          ],
          [
            [790, 106.19],
            [855, 108.94],
            [1010, 130.55],
          ],
          undefined,
        ],
        rows: [
          [
            [790, 75.59],
            [852, 75.59],
            [853, 73.89],
          ],
          [
            [790, 75.59],
            [793, 75.59],
            [794, 73.89],
          ],
          [
            [790, 74.59],
            [792, 74.59],
            [793, 72.89],
          ],
        ],
        tablet: {
          columns: [
            [
              [640, 138.64],
              [866, 193.92],
            ],
            [
              [640, 182.72],
              [866, 255.58],
            ],
            [[640, 73.31]],
            [
              [640, 122.97],
              [866, 172.02],
            ],
            undefined,
          ],
          rows: [[[640, 73.89]], [[640, 73.89]], [[640, 72.89]]],
        },
      },
      rows: 3,
      row: [73.56, 286.67, 372.67],
      note: [18, 36],
      cellHeights: [60, 28, 28, 28, undefined, undefined, 28],
      touchCellHeights: [84, 40, 40, 40, 40, 40, 40],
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
          sizing: 'fill',
          selfBanded: true,
        },
        { key: 'state', label: 'Status', custom: true, sizing: 'fill' },
        { key: 'build', label: 'Build', custom: true, tablet: 'wide' },
        { key: 'queue', label: 'Polls', custom: true, sizing: 'content' },
        { key: 'workflow', label: 'Workflow slots', custom: true },
        { key: 'activity', label: 'Activity slots', custom: true },
        {
          key: 'resources',
          label: 'Resources',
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
          <WorkerTitle
            workerKey={worker.key}
            href={worker.keyHref}
            identity={worker.identity}
          />
        {:else if key === 'state'}
          <span class="stack phrases">
            <StatusBadge
              word={worker.state}
              tone={worker.state === 'Running' ? 'success' : undefined}
            />
            {#if worker.heartbeatAge !== undefined}<span class="muted">
                <span class="whole spoken">Last heartbeat</span>
                <span class="whole">
                  {worker.heartbeatAge}<span class="spoken">{' ago'}</span>
                </span>
              </span>{/if}
          </span>
        {:else if key === 'build'}
          {#if worker.build === undefined}<span class="muted">
              Not reported
            </span>{:else}<span class="build">
              {#if worker.buildHref}<Link href={worker.buildHref}>
                  <Badge size="sm" monospace truncate>{worker.build}</Badge>
                </Link>{:else}<Badge size="sm" monospace truncate>
                  {worker.build}
                </Badge>{/if}
            </span>{/if}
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
            )}{:else}<span class="muted" aria-label="Not reported">
              —
            </span>{/if}
        {:else if key === 'resources'}
          {#if worker.capacity && (worker.cpu !== undefined || worker.memory !== undefined)}
            <span class="resources-value">
              <span>
                {worker.cpu === undefined
                  ? 'CPU not reported'
                  : `CPU ${percent(worker.cpu)}`}
              </span>
              <span>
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
  {#if inventory.moreError}
    <div data-workers-more-failed>
      <ReadFailure
        error={inventory.moreError}
        heading="More workers"
        onretry={() => void inventory.loadMore()}
      />
    </div>
  {:else if inventory.hasMore && !loadingList}
    <div class="more">
      <Button
        variant="secondary"
        label={inventory.loadingMore
          ? 'Loading more workers'
          : 'Load more workers'}
        disabled={inventory.loadingMore}
        onclick={() => void inventory.loadMore()}
      />
    </div>
  {/if}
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
  .more {
    margin-block-start: var(--cinder-space-4);
  }
  .stack {
    display: grid;
    gap: var(--cinder-space-1);
  }
  .slot {
    display: grid;
    gap: var(--cinder-space-1);
    min-inline-size: 5rem;
  }
  .count {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: var(--cinder-space-2);
  }
  .muted {
    color: var(--cinder-text-muted);
    font-size: 0.9em;
  }
  /* A build is a release number or an SDK's build id, which runs to 80 characters and more and would
     set the column's width and push the columns after it off the table. Its badge ends in an
     ellipsis at 6rem, with the whole build in its tooltip and on the worker's own page; a badge's own
     `max-inline-size: 100%` caps nothing in a column that sizes to its content, so the cap is here. */
  .build {
    display: inline-block;
    max-inline-size: 6rem;
  }
  /* A stacked card says a meter's row apart from the row under it: the bar closes one row and the next
     row's label and value start a row's pitch below it, as two single lines do. */
  @container cinder-table not (min-width: 640px) {
    .slot {
      padding-block-end: var(--cinder-space-2);
    }
    /* A card's value has the room of a line, so the build runs to its end before its ellipsis. */
    .build {
      max-inline-size: 100%;
    }
    /* A card's value has the room of a line, so a worker's state and its heartbeat share one line.
       The card says the age alone (`3 min` beside `Heartbeat stopped`): `Last heartbeat` and `ago`
       are still read aloud, and the table, whose column is narrow, says them in full under the
       state. */
    .phrases {
      display: flex;
      flex-wrap: wrap;
      align-items: baseline;
      column-gap: var(--cinder-space-2);
      row-gap: var(--cinder-space-1);
    }
    .spoken {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      margin: -1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
  /* A worker's CPU and memory are one line in the same face, in a table too, and the memory moves to
     a line of its own only where the column has no room for both. */
  .resources-value {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--cinder-space-2);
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

<script lang="ts">
  // One worker, from `worker.describe`: its key and identity, its status, its capacity as of its
  // last heartbeat, and the build and task queue it runs. A worker whose heartbeat stopped reports
  // no capacity now, and the page says that is not the same as none free. It changes nothing.
  import {
    Breadcrumbs,
    DescriptionList,
    Meter,
    PageHeader,
    Skeleton,
    Text,
    type DescriptionListItem,
  } from '@lostgradient/cinder';
  import type { Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import ReadFailure from '../../../components/read-failure.svelte';
  import StateGate from '../../../components/state-gate.svelte';
  import StatusBadge from '../../../components/status-badge.svelte';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { resolveLink } from '../../../host/links.js';
  import { createReadOperation } from '../../../resources/read-operation.svelte.js';
  import { clock } from '../../task-queue/lib/queue-facts.js';
  import { percent } from '../../task-queue/lib/telemetry.js';
  import { describeWorker } from '../operations.js';
  import { reportsCapacity, workerRow } from '../lib/worker-rows.js';

  let { workerInstanceKey }: { workerInstanceKey: string } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const namespace = $derived(host().scope.namespace);

  const detail = createReadOperation({
    operation: describeWorker,
    transport,
    scope,
    readInput: () => ({ namespace: namespace ?? '', workerInstanceKey }),
    enabled: () => namespace !== undefined,
  });
  $effect(() => detail.activate());

  const description = $derived(detail.result?.data);
  const readAt = $derived.by(() => {
    void detail.result;
    return Date.now();
  });
  const row = $derived(
    description === undefined
      ? undefined
      : workerRow(
          {
            workerInstanceKey: description.heartbeat.workerInstanceKey,
            workerIdentity: description.heartbeat.workerIdentity,
            taskQueue: description.heartbeat.taskQueue,
            status: description.heartbeat.status,
            statusCode: description.heartbeat.statusCode,
            observation: description.heartbeat.observation,
          },
          { kind: 'read', description },
          readAt,
        ),
  );
  const notFound = $derived(detail.initialError?.code === 'NOT_FOUND');
  const loading = $derived(
    namespace !== undefined &&
      description === undefined &&
      detail.initialError === undefined,
  );

  const link = (
    id: 'workers' | 'task-queue' | 'deployments',
    parameters: object,
  ) =>
    resolveLink(host().links, id, {
      connectionId: host().scope.connectionId,
      namespace: namespace ?? '',
      ...parameters,
    } as never);
  const listHref = $derived(link('workers', {}));
  const queueHref = $derived(
    row === undefined
      ? undefined
      : link('task-queue', { taskQueue: row.taskQueue, taskType: 'workflow' }),
  );
  const buildHref = $derived(
    row?.build === undefined || row.deployment === undefined
      ? undefined
      : link('deployments', {
          deploymentName: row.deployment,
          buildId: row.build,
        }),
  );

  const meters = $derived.by(() => {
    if (row === undefined) return [];
    return [
      ...(row.workflow === undefined
        ? []
        : [{ name: 'Workflow slots', slots: row.workflow }]),
      ...(row.activity === undefined
        ? []
        : [{ name: 'Activity slots', slots: row.activity }]),
    ];
  });
  const items = $derived.by<DescriptionListItem[]>(() => {
    if (row === undefined) return [];
    const list: DescriptionListItem[] = [
      {
        term: 'Last heartbeat',
        definition:
          row.heartbeatAt === undefined
            ? 'Not reported'
            : `${row.heartbeatAgo}, at ${clock(row.heartbeatAt)} UTC`,
      },
    ];
    list.push({
      term: 'Polls',
      definition: { type: 'code', value: row.taskQueue },
      ...(queueHref === undefined ? {} : { href: queueHref }),
    });
    if (row.build !== undefined)
      list.push({
        term: 'Build',
        definition: { type: 'code', value: row.build },
        ...(buildHref === undefined ? {} : { href: buildHref }),
      });
    return list;
  });
</script>

{#snippet identifier()}<span class="kind">Worker</span><code class="identifier">
    {workerInstanceKey}
  </code>{/snippet}

<PageHeader
  headingLevel={1}
  title={identifier as Snippet}
  titleText={workerInstanceKey}
  description={row === undefined
    ? loading
      ? (descriptionHold as Snippet)
      : undefined
    : (describedIdentity as Snippet)}
>
  {#snippet breadcrumbs()}
    <Breadcrumbs
      items={[
        {
          label: 'Workers',
          ...(listHref === undefined ? {} : { href: listHref }),
        },
        { label: workerInstanceKey },
      ]}
    />
  {/snippet}
  {#snippet status()}
    {#if row !== undefined}
      <StatusBadge
        word={row.state}
        tone={row.state === 'Running' ? 'success' : undefined}
      />
    {:else if loading}
      <!-- The badge is held in its own metrics, invisible, with a bar over it, so the title block is
           as tall while the read is out as it is once it answers. -->
      <span class="hold-text" aria-hidden="true">
        <span class="ghost"><StatusBadge word="Running" /></span>
        <span class="bar"><Skeleton width="3rem" height="0.75rem" /></span>
      </span>
    {/if}
  {/snippet}
</PageHeader>

{#snippet descriptionHold()}
  <span class="hold-text" aria-hidden="true">
    <span class="ghost">Identity worker@lab</span>
    <span class="bar"><Skeleton width="10rem" height="0.75rem" /></span>
  </span>
{/snippet}

{#snippet describedIdentity()}Identity <code>{row?.identity}</code>{/snippet}

{#snippet placeholder()}
  <div class="detail">
    <div class="content">
      <div class="hold hold-capacity">
        <Skeleton height="1.5rem" width="14rem" />
        <div class="hold-meters">
          {#each [0, 1, 2, 3] as item (item)}
            <div class="hold-term">
              <Skeleton height="0.8rem" width="40%" />
              <Skeleton height="1rem" width="100%" />
              <Skeleton height="0.8rem" width="50%" />
            </div>
          {/each}
        </div>
      </div>
    </div>
    <aside class="rail">
      <div class="hold hold-rail">
        {#each [0, 1, 2] as item (item)}
          <div class="hold-term">
            <Skeleton height="0.8rem" width="40%" />
            <Skeleton height="1.1rem" width="70%" />
          </div>
        {/each}
      </div>
    </aside>
  </div>
{/snippet}

{#if namespace === undefined}
  <Text variant="caption" as="p" role="status">
    This page needs a namespace, and the host gave it none.
  </Text>
{:else if detail.initialError && !notFound}
  <ReadFailure
    error={detail.initialError}
    heading="This worker"
    onretry={() => void detail.refresh().catch(() => undefined)}
  />
{:else}
  <StateGate
    state={loading ? 'loading' : notFound ? 'empty' : 'loaded'}
    noun={`worker ${workerInstanceKey}`}
    shape={{ kind: 'blocks', spaced: true, blocks: [] }}
    placeholder={placeholder as Snippet}
    empty={{
      title: 'No worker by this key',
      description: 'The registry does not list it.',
      kind: 'not-found',
    }}
  >
    {#if row !== undefined}
      <div class="detail" data-worker={row.key} data-worker-state={row.state}>
        <div class="content">
          {#if reportsCapacity(row)}
            <section class="capacity" aria-labelledby="capacity-title">
              <Text variant="h4" as="h2" id="capacity-title">
                Capacity at its last heartbeat
              </Text>
              <div class="meters">
                {#each meters as item (item.name)}
                  <div class="meter">
                    <span class="label">{item.name}</span>
                    <Meter
                      value={item.slots.used}
                      max={Math.max(1, item.slots.used + item.slots.available)}
                      verdict={item.slots.available === 0
                        ? { level: 'high', label: 'Every slot is in use' }
                        : undefined}
                      ariaLabel={`${item.name} in use`}
                    />
                    <Text variant="caption" as="span">
                      {item.slots.used} in use, {item.slots.available} available
                    </Text>
                  </div>
                {/each}
                {#each [{ name: 'CPU', value: row.cpu }, { name: 'Memory', value: row.memory }] as item (item.name)}
                  {#if item.value !== undefined}
                    <div class="meter">
                      <span class="label">{item.name}</span>
                      <Meter
                        value={item.value * 100}
                        verdict={item.value >= 0.9
                          ? { level: 'high', label: 'Near the limit' }
                          : undefined}
                        ariaLabel={`${item.name} utilization`}
                      />
                      <Text variant="caption" as="span">
                        {percent(item.value)}
                      </Text>
                    </div>
                  {/if}
                {/each}
              </div>
              {#if row.heartbeatAt !== undefined}<Text variant="caption" as="p">
                  From this worker's heartbeat at {clock(row.heartbeatAt)} UTC, not
                  the whole fleet.
                </Text>{/if}
            </section>
          {:else if row.state === 'Heartbeat stopped'}
            <Text as="p" data-worker-no-capacity>
              Its heartbeat stopped {row.heartbeatAgo}, so it reports no slots,
              CPU or memory. That is not the same as none free.
            </Text>
          {:else}
            <Text as="p" data-worker-no-capacity>
              It reports no slots, CPU or memory in its heartbeat. That is not
              the same as none free.
            </Text>
          {/if}
        </div>
        <aside class="rail" aria-label="Worker details">
          <DescriptionList stack {items} />
        </aside>
      </div>
    {/if}
  </StateGate>
{/if}

<style>
  .kind {
    display: block;
    color: var(--cinder-text-muted);
    font-family: var(--cinder-font-sans);
    font-size: var(--cinder-text-sm);
    font-weight: var(--cinder-font-normal);
    line-height: var(--cinder-leading-snug);
  }
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    font-weight: inherit;
    overflow-wrap: anywhere;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  .detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 18rem);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  .content {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--cinder-space-5);
    min-inline-size: 0;
  }
  .capacity {
    display: grid;
    gap: var(--cinder-space-4);
  }
  .meters {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr));
    gap: var(--cinder-space-5);
    max-inline-size: 44rem;
  }
  .meter {
    display: grid;
    gap: var(--cinder-space-1);
  }
  .label {
    font-weight: 600;
  }
  /* Each block holds the height the loaded block measures for a worker that heartbeats: the
     capacity as a block of meters in rows (or one column on a phone), and the rail's three rows. */
  .hold-capacity {
    block-size: 251px;
    overflow: hidden;
  }
  .hold-rail {
    block-size: 175px;
    overflow: hidden;
  }
  @media (max-width: 699px) {
    .hold-capacity {
      block-size: 419px;
    }
  }
  .hold-text {
    position: relative;
    display: inline-flex;
  }
  .ghost {
    visibility: hidden;
  }
  .bar {
    position: absolute;
    inset-block-start: 50%;
    inset-inline-start: 0;
    transform: translateY(-50%);
  }
  .hold {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--cinder-space-4);
    align-content: start;
    min-inline-size: 0;
  }
  .hold-meters {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(14rem, 100%), 1fr));
    gap: var(--cinder-space-5);
    max-inline-size: 44rem;
  }
  .hold-term {
    display: grid;
    gap: var(--cinder-space-1);
  }
  @media (max-width: 1100px) {
    .detail {
      grid-template-columns: minmax(0, 1fr);
      row-gap: var(--cinder-space-6);
    }
  }
</style>

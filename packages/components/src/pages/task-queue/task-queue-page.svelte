<script lang="ts">
  // One task queue and one task type, named by the link that opened it. The page reads the queue's
  // statistics, pollers, routing, configuration and partitions, and offers three reads of its own:
  // a diagnosis of its capacity, a telemetry read from a metrics source the host installs, and,
  // where the host connects a fleet, a reviewed change to the number of worker replicas. Nothing
  // here changes the queue's own configuration: the design draws no control for it.
  import {
    Collapsible,
    PageHeader,
    Section,
    Skeleton,
    type DescriptionListItem,
  } from '@lostgradient/cinder';
  import { untrack, type Snippet } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import ReadFailure from '../../components/read-failure.svelte';
  import StateGate from '../../components/state-gate.svelte';
  import { getTemporalUiHost } from '../../host/context.js';
  import { resolveLink } from '../../host/links.js';
  import { createCapabilityResource } from '../../resources/capability-resource.svelte.js';
  import { createReadOperation } from '../../resources/read-operation.svelte.js';
  import FleetScaling from './components/fleet-scaling.svelte';
  import QueueConfiguration from './components/queue-configuration.svelte';
  import QueueDiagnosis from './components/queue-diagnosis.svelte';
  import QueuePollers from './components/queue-pollers.svelte';
  import QueueSummary from './components/queue-summary.svelte';
  import QueueTelemetry from './components/queue-telemetry.svelte';
  import { configurationItems, type Part } from './lib/configuration.js';
  import {
    lastKnownWorker,
    pollerFacts,
    pollerRows,
    type ListedWorker,
  } from './lib/pollers.js';
  import {
    agoText,
    parseTaskType,
    statisticsFacts,
    taskTypeWord,
  } from './lib/queue-facts.js';
  import {
    listWorkers,
    readPartitions,
    readSection,
    readTelemetry,
    prepareFleet,
  } from './operations.js';
  import { preciseMilliseconds, workerBuild } from '../../lib/worker-facts.js';
  import { describeWorker } from '../workers/operations.js';

  let { taskQueue, taskType }: { taskQueue: string; taskType: string } =
    $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();
  const scope = () => host().scope;
  const namespace = $derived(host().scope.namespace);
  const type = $derived(parseTaskType(taskType));
  const reference = $derived(
    type === undefined || namespace === undefined
      ? undefined
      : {
          kind: 'task-queue' as const,
          connectionId: host().scope.connectionId,
          namespace,
          taskQueue,
          taskType: type,
        },
  );
  const enabled = () => reference !== undefined;
  // A read that is held (no namespace, or a task type that is none of the three) is never sent, but
  // its input is still formed, so it takes a placeholder rather than throwing.
  const queue = () =>
    reference ?? {
      kind: 'task-queue' as const,
      connectionId: host().scope.connectionId,
      namespace: namespace ?? '',
      taskQueue,
      taskType: 'workflow' as const,
    };

  const section = (
    name: 'statistics' | 'pollers' | 'routing' | 'configuration',
  ) =>
    createReadOperation({
      operation: readSection,
      transport,
      scope,
      readInput: () => ({ queue: queue(), section: name }),
      enabled,
    });
  const statistics = section('statistics');
  const pollers = section('pollers');
  const routing = section('routing');
  const configuration = section('configuration');
  const partitions = createReadOperation({
    operation: readPartitions,
    transport,
    scope,
    readInput: () => ({ queue: queue() }),
    enabled,
  });
  $effect(() => statistics.activate());
  $effect(() => pollers.activate());
  $effect(() => routing.activate());
  $effect(() => configuration.activate());
  $effect(() => partitions.activate());

  // The workers the registry lists on this queue, to say which worker a poller is.
  const literal = (value: string) =>
    value
      .replaceAll('\\', '\\\\')
      .replaceAll("'", "''")
      .replaceAll('\0', '\\0');
  const workers = createReadOperation({
    operation: listWorkers,
    transport,
    scope,
    readInput: () => ({
      namespace: namespace ?? '',
      query: `TaskQueue = '${literal(taskQueue)}'`,
      pageSize: 50,
    }),
    enabled,
  });
  $effect(() => workers.activate());
  const listed = $derived<ListedWorker[]>(
    (workers.result?.data.entries ?? [])
      .filter((entry) => entry.taskQueue === taskQueue)
      .map((entry) => ({
        workerInstanceKey: entry.workerInstanceKey,
        workerIdentity: entry.workerIdentity,
        build: workerBuild(entry.observation),
        startedAt:
          entry.startTime === undefined
            ? undefined
            : preciseMilliseconds(entry.startTime),
      })),
  );

  const pollerList = $derived(
    pollers.result?.data.section === 'pollers'
      ? pollers.result.data.pollers
      : undefined,
  );
  // When nothing polls, the newest worker the registry lists is described, to say when it last
  // sent a heartbeat.
  const last = $derived(
    pollerList !== undefined && pollerList.length === 0
      ? lastKnownWorker(listed)
      : undefined,
  );
  const lastDescription = createReadOperation({
    operation: describeWorker,
    transport,
    scope,
    readInput: () => ({
      namespace: namespace ?? '',
      workerInstanceKey: last?.workerInstanceKey ?? '',
    }),
    enabled: () => last !== undefined,
  });
  $effect(() => lastDescription.activate());

  // What `connection.capabilities` says about the two calls this page may make. The window and the
  // count only propose the calls; each read or plan makes its own.
  const proposedAt = Date.now();
  const capabilities = createCapabilityResource({
    transport,
    scope,
    calls: () =>
      reference === undefined
        ? []
        : [
            {
              operation: readTelemetry.descriptor.id,
              input: {
                queue: reference,
                from: proposedAt - 30_000,
                to: proposedAt,
              },
            },
            {
              operation: prepareFleet.descriptor.id,
              input: { desired: { queue: reference, replicas: 1 } },
            },
          ],
  });
  $effect(() => capabilities.resource.activate());
  const telemetryKind = $derived(
    capabilities.verdict(readTelemetry.descriptor.id)?.kind,
  );
  const fleetKind = $derived(
    capabilities.verdict(prepareFleet.descriptor.id)?.kind,
  );
  const telemetryInstalled = $derived(
    telemetryKind !== 'not-installed' && telemetryKind !== 'host-configuration',
  );

  const settled = (read: { result: unknown; initialError: unknown }): boolean =>
    read.result !== undefined || read.initialError !== undefined;
  // The page is drawn once every read it makes has answered or failed, so nothing it says moves
  // when a late answer arrives.
  const loading = $derived(
    reference !== undefined &&
      !(
        settled(statistics) &&
        settled(pollers) &&
        settled(routing) &&
        settled(configuration) &&
        settled(partitions) &&
        settled(workers) &&
        (last === undefined || settled(lastDescription)) &&
        settled(capabilities.resource)
      ),
  );

  const readAt = $derived.by(() => {
    void statistics.result;
    void pollers.result;
    return untrack(() => Date.now());
  });

  const reported = $derived.by(() => {
    const data = statistics.result?.data;
    return data?.section === 'statistics' && data.state === 'reported'
      ? data.statistics
      : undefined;
  });
  const poll = $derived(
    pollerList === undefined ? undefined : pollerFacts(pollerList),
  );
  const facts = $derived(statisticsFacts(reported, poll, readAt));
  const rows = $derived(
    pollerList === undefined ? [] : pollerRows(pollerList, listed, readAt),
  );
  const lastWorker = $derived.by(() => {
    if (last === undefined) return undefined;
    const heartbeat = lastDescription.result?.data.heartbeat.heartbeatTime;
    return {
      key: last.workerInstanceKey,
      heartbeat:
        heartbeat === undefined
          ? undefined
          : agoText(readAt - preciseMilliseconds(heartbeat)),
    };
  });

  const part = <Value,>(read: {
    result: { data: Value } | undefined;
    initialError: { code: string } | undefined;
  }): Part<Value> =>
    read.result !== undefined
      ? { state: 'ready', value: read.result.data }
      : read.initialError !== undefined
        ? { state: 'failed', code: read.initialError.code }
        : { state: 'loading' };
  const items = $derived.by<DescriptionListItem[]>(() => {
    if (type === undefined) return [];
    const routingPart = part(routing);
    const configurationPart = part(configuration);
    return configurationItems({
      routing:
        routingPart.state === 'ready' && routingPart.value.section !== 'routing'
          ? { state: 'failed', code: 'INVALID_RESPONSE' }
          : (routingPart as never),
      configuration:
        configurationPart.state === 'ready' &&
        configurationPart.value.section !== 'configuration'
          ? { state: 'failed', code: 'INVALID_RESPONSE' }
          : (configurationPart as never),
      partitions: part(partitions),
      taskType: type,
      versionHref: (deployment, buildId) =>
        resolveLink(host().links, 'deployments', {
          connectionId: host().scope.connectionId,
          namespace: namespace ?? '',
          deploymentName: deployment,
          buildId,
        }),
      deploymentHref: (deployment) =>
        resolveLink(host().links, 'deployments', {
          connectionId: host().scope.connectionId,
          namespace: namespace ?? '',
          deploymentName: deployment,
          buildId: '',
        }),
    });
  });

  const description = $derived(
    type === undefined
      ? 'Times are UTC.'
      : `${taskTypeWord[type]} task queue. Times are UTC.`,
  );
  const gateState = $derived(
    type === undefined ? 'empty' : loading ? 'loading' : 'loaded',
  );
</script>

{#snippet title()}<span class="kind">Task queue</span><code class="identifier">
    {taskQueue}
  </code>{/snippet}

<PageHeader
  headingLevel={1}
  title={title as Snippet}
  titleText={taskQueue}
  {description}
/>

{#snippet placeholder()}
  <!-- The loaded page's own blocks, in its own two columns. Each block holds the loaded height. -->
  <div class="detail">
    <div class="content page-layout hold-content">
      <div class="hold hold-stats">
        <Skeleton height="2.25rem" width="55%" />
        <div class="hold-figures">
          {#each [0, 1, 2, 3] as item (item)}
            <div class="hold-term">
              <Skeleton height="0.8rem" width="55%" />
              <Skeleton height="1.1rem" width="40%" />
            </div>
          {/each}
        </div>
        <Skeleton height="0.8rem" width="30%" />
      </div>
      <div class="hold hold-configuration">
        <Skeleton height="1.25rem" width="9rem" />
      </div>
      <div class="hold hold-pollers page-layout-sections">
        <Skeleton height="1.5rem" width="9rem" />
        {#each [0, 1] as row (row)}
          <div class="hold-poller">
            {#each [0, 1, 2, 3] as cell (cell)}
              <div class="hold-term">
                <Skeleton height="0.8rem" width="45%" />
                <Skeleton height="1.1rem" width="{[70, 50, 40, 55][cell]}%" />
              </div>
            {/each}
          </div>
        {/each}
      </div>
      {#each [0, 1, 2] as block (block)}
        <div
          class="hold hold-section hold-section-{block} page-layout-sections"
        >
          <Skeleton height="1.5rem" width="11rem" />
          <Skeleton height="0.8rem" width="70%" />
          <Skeleton height="2.5rem" width="min(11rem, 100%)" />
        </div>
      {/each}
    </div>
    <aside class="rail hold-rail">
      {#each [0, 1, 2, 3, 4, 5] as item (item)}
        <div class="hold-term">
          <Skeleton height="0.8rem" width="40%" />
          <Skeleton height="1.1rem" width="70%" />
        </div>
      {/each}
    </aside>
  </div>
{/snippet}

<StateGate
  state={gateState}
  noun={`${taskQueue} task queue`}
  shape={{ kind: 'blocks', spaced: true, blocks: [] }}
  placeholder={placeholder as Snippet}
  empty={{
    title: 'No task queue by this name',
    description:
      'A task queue is read for one task type: workflow, activity or nexus.',
    kind: 'not-found',
  }}
>
  <div class="detail" data-task-queue={taskQueue} data-task-type={type}>
    <div class="content page-layout">
      {#if statistics.initialError !== undefined}
        <ReadFailure
          error={statistics.initialError}
          heading="The queue's statistics"
          onretry={() => void statistics.refresh().catch(() => undefined)}
        />
      {:else}
        <QueueSummary {facts} />
      {/if}

      <div class="inline-configuration" data-queue-configuration="inline">
        <Collapsible variant="flat" trigger="Configuration">
          <QueueConfiguration {items} />
        </Collapsible>
      </div>

      <QueuePollers
        {taskQueue}
        taskType={type ?? ''}
        {rows}
        failed={pollers.initialError}
        {lastWorker}
        onretry={() => void pollers.refresh().catch(() => undefined)}
      />

      <Section title="Diagnose capacity" level={2}>
        {#if type !== undefined}
          <QueueDiagnosis {taskQueue} pageTaskType={type} />
        {/if}
      </Section>

      <Section
        title="Telemetry"
        level={2}
        description="A separate read of the metrics source the host installs. Not part of Temporal."
      >
        {#if type !== undefined}
          <QueueTelemetry
            {taskQueue}
            pageTaskType={type}
            installed={telemetryInstalled}
          />
        {/if}
      </Section>

      <Section
        title="Worker fleet"
        level={2}
        description="Scale the Workers that poll this queue, where the host allows it."
      >
        {#if type !== undefined}
          <FleetScaling {taskQueue} taskType={type} kind={fleetKind} />
        {/if}
      </Section>
    </div>
    <aside
      class="rail"
      aria-label="Configuration and routing"
      data-queue-configuration="rail"
    >
      <QueueConfiguration {items} />
    </aside>
  </div>
</StateGate>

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
  .detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr) minmax(0, 16rem);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  .content {
    min-inline-size: 0;
  }
  .rail {
    display: grid;
    gap: var(--cinder-space-4);
    min-inline-size: 0;
  }
  .inline-configuration {
    display: none;
  }
  @media (max-width: 1100px) {
    .detail {
      grid-template-columns: minmax(0, 1fr);
    }
    .rail {
      display: none;
    }
    .inline-configuration {
      display: block;
    }
  }
  .hold {
    display: grid;
    gap: var(--cinder-space-3);
    align-content: start;
    min-inline-size: 0;
    overflow: hidden;
  }
  .hold-figures {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: var(--cinder-space-4);
  }
  @container queue-content (min-width: 623px) {
    .hold-figures {
      grid-template-columns: repeat(auto-fit, minmax(min(9rem, 100%), 1fr));
    }
  }
  .hold-term {
    display: grid;
    gap: var(--cinder-space-1);
  }
  /* Each rail row holds the 58.5px pitch the loaded rail's rows measure (a term over its value and the
     rule between rows), so no fact moves when the configuration arrives. */
  .hold-rail {
    gap: 0;
  }
  .hold-rail .hold-term {
    block-size: 58.5px;
    align-content: start;
  }
  .hold-poller {
    display: grid;
  }
  /* Each block holds the height the loaded block measures for a queue with two pollers. What the loaded
     blocks measure depends on the width of the column they sit in, and not on the screen's: the
     shell's sidebar takes 310px from the column at 900px and wider, and the rail takes more from
     1101px, so a column as narrow as a phone's sits on a 1200px screen. The column is the container,
     and each block's height changes at the width where the loaded block's content wraps: the four
     figures need 623px, the pollers table stacks below 640px (Cinder's own width for it), and the
     telemetry's controls and the diagnosis's fields wrap at the widths below. Measured every 2px
     across 360 to 1400px, in a mouse and a touch pointer (see the placeholder spec). */
  .hold-content {
    container: queue-content / inline-size;
  }
  .hold-stats {
    block-size: 237px;
  }
  .hold-configuration {
    display: none;
    block-size: 36px;
  }
  .hold-pollers {
    block-size: 338px;
  }
  .hold-section-0 {
    block-size: 215px;
  }
  .hold-section-1 {
    block-size: 271px;
  }
  .hold-section-2 {
    block-size: 217px;
  }
  .hold-poller {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--cinder-space-2);
  }
  @media (max-width: 1100px) {
    .hold-configuration {
      display: grid;
    }
  }
  @container queue-content (min-width: 373px) {
    .hold-stats {
      block-size: 202px;
    }
  }
  @container queue-content (min-width: 375px) {
    .hold-section-0 {
      block-size: 221px;
    }
  }
  @container queue-content (min-width: 383px) {
    .hold-section-2 {
      block-size: 197px;
    }
  }
  @container queue-content (min-width: 463px) {
    .hold-section-1 {
      block-size: 251px;
    }
  }
  @container queue-content (min-width: 527px) {
    .hold-section-1 {
      block-size: 185px;
    }
  }
  @container queue-content (min-width: 613px) {
    .hold-section-0 {
      block-size: 142px;
    }
  }
  @container queue-content (min-width: 623px) {
    .hold-stats {
      block-size: 146px;
    }
  }
  @container queue-content (min-width: 640px) {
    .hold-pollers {
      block-size: 181px;
    }
    .hold-poller {
      grid-template-columns: repeat(4, minmax(0, 1fr));
      gap: var(--cinder-space-4);
    }
  }
  /* Under a touch the controls of each section are a finger tall, and a stacked poller's links with them. */
  @media (pointer: coarse) {
    .hold-pollers {
      block-size: 387px;
    }
    .hold-section-0 {
      block-size: 227px;
    }
    .hold-section-1 {
      block-size: 303px;
    }
    .hold-section-2 {
      block-size: 231px;
    }
    @container queue-content (min-width: 375px) {
      .hold-section-0 {
        block-size: 221px;
      }
    }
    @container queue-content (min-width: 383px) {
      .hold-section-2 {
        block-size: 211px;
      }
    }
    @container queue-content (min-width: 463px) {
      .hold-section-1 {
        block-size: 283px;
      }
    }
    @container queue-content (min-width: 527px) {
      .hold-section-1 {
        block-size: 201px;
      }
    }
    @container queue-content (min-width: 607px) {
      .hold-pollers {
        block-size: 443px;
      }
    }
    /* From 900px of screen a stacked poller is as tall as it is from 607px of column, whatever the column. */
    @media (min-width: 900px) {
      .hold-pollers {
        block-size: 443px;
      }
    }
    @container queue-content (min-width: 613px) {
      .hold-section-0 {
        block-size: 142px;
      }
    }
    @container queue-content (min-width: 640px) {
      .hold-pollers {
        block-size: 181px;
      }
    }
  }
</style>

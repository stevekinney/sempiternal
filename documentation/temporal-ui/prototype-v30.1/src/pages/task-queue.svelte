<script lang="ts">
  // One task queue and one task type, named by the link that opened it. billing is the stuck example; orders is the
  // versioned one its pollers come from; any other queue shows the same quiet example under its own name.
  // `pollers=none` shows a queue as a run with no worker sees it.
  import FitTable from '../components/fit-table.svelte';
  import FleetScaling from '../components/fleet-scaling.svelte';
  import QueueDiagnosis from '../components/queue-diagnosis.svelte';
  import QueueTelemetry from '../components/queue-telemetry.svelte';
  import ExampleControls from '../components/example-controls.svelte';
  import StateGate from '../components/state-gate.svelte';
  import { Badge, Collapsible, DescriptionList, Link, PageHeader, Section, Select, Skeleton, Spotlight, Text, Toggle } from '@lostgradient/cinder';
  import { buildHref, href } from '../links';
  import { pollers, workers } from '../sample';
  import { statsFor, type QueueTaskType } from '../sample-queues';
  import { telemetryHosts, type TelemetryHost } from '../sample-capacity';
  import { deepLink } from '../state.svelte';

  const queue = deepLink.parameters.queue ?? 'billing';
  const taskType: QueueTaskType = deepLink.parameters.taskType === 'activity' ? 'activity' : 'workflow';
  // A link can open the diagnosis with an exact input: `taskType`, `interval` in milliseconds, and
  // `from=explain` when `workflow.explain` supplied it. `section` scrolls to what a follow-up named.
  const diagnosisInput = { taskType: deepLink.parameters.taskType, interval: Number(deepLink.parameters.interval ?? 0) || 0, fromExplain: deepLink.parameters.from === 'explain' };
  // Each example the notes strip offers can also be named in the address: `telemetry`, `fleet` (`none`, or what the fleet host does), `report`.
  let telemetryHost = $state<TelemetryHost>(telemetryHosts.some((item) => item.value === deepLink.parameters.telemetry) ? (deepLink.parameters.telemetry as TelemetryHost) : 'reports');
  let fleetInstalled = $state(deepLink.parameters.fleet !== 'none');
  const sectionTarget = { statistics: 'queue-statistics', pollers: 'queue-pollers', configuration: 'queue-configuration', routing: 'queue-configuration' }[deepLink.parameters.section ?? ''];
  $effect(() => {
    if (!sectionTarget) return;
    requestAnimationFrame(() => {
      const visible = [...document.querySelectorAll(`#${sectionTarget}, #${sectionTarget}-inline`)].find((element) => (element as HTMLElement).offsetParent !== null);
      visible?.scrollIntoView({ block: 'center' });
    });
  });
  const billing = queue === 'billing';
  const noPollers = deepLink.parameters.pollers === 'none';
  const stats = statsFor(queue, taskType, noPollers);
  const versioned = queue === 'orders';
  const kind = queue.endsWith('-nexus') ? 'Nexus' : taskType === 'activity' ? 'Activity' : 'Workflow';
  // A poller's identity is shared by both lab workers; its build says which one it is.
  const workerFor = (build: string) => workers.find((item) => item.identity === 'worker@lab' && item.build === build)?.key ?? '';
  const rows = pollers.map((item, index) => ({ ...item, id: String(index), worker: workerFor(item.build), key: workerFor(item.build) }));
  const routing = versioned
    ? [
        { term: 'Deployment', definition: { type: 'code' as const, value: 'orders' }, href: href('deployments') },
        { term: 'Current version', definition: { type: 'code' as const, value: '2026.11.13' }, href: buildHref('2026.11.13') },
        { term: 'Ramp', definition: '2026.11.20 at 25%' },
      ]
    : billing
      ? [
          { term: 'Deployment', definition: { type: 'code' as const, value: 'billing' } },
          { term: 'Current version', definition: { type: 'code' as const, value: '2026.11.13' } },
          { term: 'Ramp', definition: { type: 'empty' as const, label: 'None' } },
        ]
      : [{ term: 'Deployment', definition: { type: 'empty' as const, label: 'None, its workers are not versioned' } }];
  const configuration = [
    ...routing,
    { term: 'Rate limit', definition: { type: 'empty' as const, label: 'None configured' } },
    { term: 'Fairness', definition: 'Off' },
    { term: 'Partitions', definition: '4 read, 4 write' },
  ];
  const absent = 'Not reported by the server';
  const number = (value: number | undefined, suffix = '') => (value === undefined ? absent : `${value.toLocaleString('en-US')}${suffix}`);
  const headline = $derived(
    stats.status === 'Stuck' ? `${number(stats.backlog)} tasks waiting, no pollers` : stats.status === 'Backlog' ? `${number(stats.backlog)} tasks waiting` : stats.backlog === undefined ? 'Backlog not reported' : `${stats.pollers} ${stats.pollers === 1 ? 'poller' : 'pollers'}, last poll ${stats.lastPoll}`,
  );
</script>

{#snippet placeholder()}
  <!-- The loaded page's own blocks, in its own two columns. Each block holds the loaded height. Who polls it is the one block that depends on the queue (a table of pollers, or one sentence), so it holds the middle. -->
  <div class="detail">
    <div class="content">
      <div class="ph ph-stats">
        <Skeleton height="2.25rem" width="55%" />
        <div class="phone-only"><Skeleton height="2.25rem" width="40%" /></div>
        <div class="ph-figures">{#each [0, 1, 2, 3, 4] as item (item)}<div class:phone-only={item === 4}><Skeleton height="0.8rem" width="55%" /><Skeleton height="1.1rem" width="40%" /></div>{/each}</div>
        <Skeleton height="0.8rem" width="30%" />
      </div>
      <div class="ph ph-configuration"><Skeleton height="1.25rem" width="9rem" /></div>
      <div class="ph ph-pollers">
        <Skeleton height="1.5rem" width="9rem" />
        <div class="ph-table">
          {#each [0, 1] as row (row)}
            <div class="ph-poller">{#each [0, 1, 2, 3] as cell (cell)}<div class="ph-term"><Skeleton height="0.8rem" width="45%" /><Skeleton height="1.1rem" width="{[70, 50, 40, 55][cell]}%" /></div>{/each}</div>
          {/each}
        </div>
      </div>
      {#each [0, 1, 2] as section (section)}
        <div class="ph ph-section ph-section-{section}">
          <Skeleton height="1.5rem" width="11rem" />
          <Skeleton height="0.8rem" width="70%" />
          <div class="ph-controls"><Skeleton height="2.5rem" width="min(11rem, 100%)" /><Skeleton height="2.5rem" width="min(11rem, 100%)" /><Skeleton height="2.5rem" width="7rem" /></div>
        </div>
      {/each}
    </div>
    <aside class="rail ph-rail">
      {#each [0, 1, 2, 3, 4, 5] as item (item)}<div class="ph-term"><Skeleton height="0.8rem" width="40%" /><Skeleton height="1.1rem" width="70%" /></div>{/each}
    </aside>
  </div>
{/snippet}

<PageHeader headingLevel={1} title={queue} description={`${kind} task queue. Times are UTC.`} />

<ExampleControls>
  <Select id="telemetry-host" size="sm" bind:value={telemetryHost} label="Example: telemetry" options={telemetryHosts} />
  <Toggle id="fleet-installed" label="Example: a Worker fleet is connected" bind:checked={fleetInstalled} />
</ExampleControls>

<StateGate
  noun={`${queue} task queue`}
  shape={{ kind: 'blocks', spaced: true, blocks: [] }}
  {placeholder}
  empty={{ title: 'No task queue by this name', description: 'No worker has polled it and no run names it.', icon: '<path d="M4 6h16M4 12h16M4 18h16" />' }}
>
<div class="detail">
  <div class="content">
    <div id="queue-statistics" class="anchor stats">
      <Spotlight value={headline} status={stats.status === 'Stuck' ? 'danger' : stats.status === 'Backlog' ? 'warning' : 'online'} statusLabel={stats.status}>
        {#snippet caveat()}{#if stats.status === 'Stuck'}Open runs on this queue make no progress until a worker polls it{/if}{/snippet}
      </Spotlight>
      <dl class="figures">
        <div><dt>Backlog</dt><dd>{number(stats.backlog)}</dd></div>
        <div><dt>Oldest task</dt><dd>{stats.oldest ?? (stats.backlog === 0 ? 'None waiting' : absent)}</dd></div>
        <div><dt>Added per second</dt><dd>{number(stats.added)}</dd></div>
        <div><dt>Dispatched per second</dt><dd>{number(stats.dispatched)}</dd></div>
        {#if stats.status !== 'No backlog'}<div><dt>Pollers</dt><dd>{stats.pollers}{stats.lastPoll ? `, last poll ${stats.lastPoll}` : ''}</dd></div>{/if}
      </dl>
      <Text variant="caption" as="p">Approximate, as the server reports it.</Text>
    </div>

    <div id="queue-configuration-inline" class="anchor inline-configuration">
      <Collapsible variant="flat" trigger="Configuration">
        <DescriptionList stack items={configuration} />
      </Collapsible>
    </div>

    <div id="queue-pollers" class="anchor">
      <Section title="Who polls it" level={2}>
        {#if stats.pollers === 0}
          <p class="lead">No pollers in the last 5 minutes.{#if stats.lastWorker}{' '}The last known worker was <Link href={href('workers', { worker: stats.lastWorker.key })}><code>{stats.lastWorker.key}</code></Link>; its heartbeat stopped {stats.lastWorker.stopped}.{/if}</p>
        {:else}
          <FitTable touchLinks
            caption={`Pollers on ${queue}, ${taskType}`}
            columns={[
              { key: 'key', label: 'Worker', rowHeader: true, custom: true },
              { key: 'build', label: 'Build', custom: true },
              { key: 'lastAccess', label: 'Last poll' },
              { key: 'ratePerSecond', label: 'Rate limit per second' },
            ]}
            {rows}
          >
            {#snippet cell({ row, key, value })}
              {#if key === 'key'}
                <span class="stack"><Link href={href('workers', { worker: String(row.worker) })}><code>{String(value)}</code></Link><span class="muted">{row.identity}</span></span>
              {:else}
                <Link href={buildHref(String(value))}><Badge size="sm" monospace>{String(value)}</Badge></Link>
              {/if}
            {/snippet}
          </FitTable>
        {/if}
      </Section>
    </div>

    <Section title="Diagnose capacity" level={2}>
      {#key queue + diagnosisInput.taskType + diagnosisInput.interval + diagnosisInput.fromExplain}
        <QueueDiagnosis {queue} {telemetryHost} initial={diagnosisInput} pageTaskType={taskType} />
      {/key}
    </Section>

    <Section title="Telemetry" level={2} description="A separate read of the metrics source the host installs. Not part of Temporal.">
      <QueueTelemetry {queue} host={telemetryHost} pageTaskType={taskType} />
    </Section>

    <Section title="Worker fleet" level={2} description="Scale the Workers that poll this queue, where the host allows it.">
      <FleetScaling {queue} installed={fleetInstalled} />
    </Section>
  </div>
  <aside class="rail anchor" id="queue-configuration" aria-label="Configuration and routing">
    <DescriptionList stack items={configuration} />
  </aside>
</div>
</StateGate>

<style>
  .stats { display: grid; gap: var(--cinder-space-3); }
  .figures { margin: 0; display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: var(--cinder-space-4); }
  .figures dt { color: var(--cinder-text-muted); font-size: var(--cinder-text-sm); }
  .figures dd { margin: 0; overflow-wrap: anywhere; }
  .stack { display: grid; gap: var(--cinder-space-1); }
  .muted { color: var(--cinder-text-muted); font-size: 0.9em; }
  .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 16rem); gap: var(--cinder-space-7); align-items: start; }
  .content { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  .rail { display: grid; gap: var(--cinder-space-4); }
  .lead { margin: 0; }
  code { font-family: var(--cinder-font-mono); }
  .inline-configuration { display: none; }
  .ph { display: grid; gap: var(--cinder-space-3); align-content: start; min-inline-size: 0; overflow: hidden; }
  .ph-stats { block-size: 195px; }
  .ph-figures { display: grid; grid-template-columns: repeat(auto-fit, minmax(9rem, 1fr)); gap: var(--cinder-space-4); }
  .ph-figures > div, .ph-term { display: grid; gap: var(--cinder-space-1); }
  .ph-configuration { display: none; block-size: 36px; }
  .ph-pollers { block-size: 128px; }
  .ph-table { display: grid; gap: var(--cinder-space-3); }
  .ph-poller { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: var(--cinder-space-4); }
  .ph-section-0 { block-size: 142px; }
  .ph-section-1 { block-size: 137px; margin-block-start: 32px; }
  .ph-section-2 { block-size: 187px; margin-block-start: 32px; }
  .ph-controls { display: flex; flex-wrap: wrap; gap: var(--cinder-space-4); align-items: end; }
  .ph-rail { gap: var(--cinder-space-4); }
  .phone-only { display: none; }
  @media (min-width: 700px) and (max-width: 1099px) {
    .ph-stats { block-size: 185px; }
    .ph-pollers { block-size: 152px; }
    .ph-section-0 { block-size: 156px; }
    .ph-section-1 { block-size: 153px; }
    .ph-section-2 { block-size: 199px; }
  }
  @media (max-width: 699px) {
    .phone-only { display: grid; }
    .ph-stats { block-size: 297px; }
    .ph-pollers { block-size: 257px; }
    .ph-poller { grid-template-columns: minmax(0, 1fr); gap: var(--cinder-space-2); }
    .ph-section-0 { block-size: 241px; }
    .ph-section-1 { block-size: 303px; }
    .ph-section-2 { block-size: 301px; }
    .ph-controls { flex-direction: column; align-items: stretch; }
    .ph-controls > :global(*) { inline-size: 100% !important; }
  }
  @media (max-width: 1100px) { .ph-configuration { display: grid; } }
  @media (max-width: 1100px) {
    .detail { grid-template-columns: minmax(0, 1fr); }
    .rail { display: none; }
    .inline-configuration { display: block; }
  }
</style>

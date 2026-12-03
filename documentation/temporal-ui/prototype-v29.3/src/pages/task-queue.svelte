<script lang="ts">
  // One task queue, named by the link that opened it. billing is the stuck example; orders is the
  // versioned one its pollers come from; any other queue shows the same healthy example under its
  // own name. `pollers=none` shows a queue as a run with no worker sees it.
  import FitTable from '../components/fit-table.svelte';
  import FleetScaling from '../components/fleet-scaling.svelte';
  import QueueDiagnosis from '../components/queue-diagnosis.svelte';
  import QueueTelemetry from '../components/queue-telemetry.svelte';
  import { Badge, Collapsible, DescriptionList, Link, PageHeader, Section, Select, Spotlight, Text, Toggle } from '@lostgradient/cinder';
  import { buildHref, href } from '../links';
  import { pollers, workers } from '../sample';
  import { telemetryHosts, type TelemetryHost } from '../sample-capacity';
  import { deepLink } from '../state.svelte';

  const queue = deepLink.parameters.queue ?? 'billing';
  // A link can open the diagnosis with an exact input: `taskType`, `interval` in milliseconds, and
  // `from=explain` when `workflow.explain` supplied it. `section` scrolls to what a follow-up named.
  const diagnosisInput = { taskType: deepLink.parameters.taskType, interval: Number(deepLink.parameters.interval ?? 0) || 0, fromExplain: deepLink.parameters.from === 'explain' };
  let telemetryHost = $state<TelemetryHost>('reports');
  let fleetInstalled = $state(true);
  const sectionTarget = { statistics: 'queue-statistics', pollers: 'queue-pollers', configuration: 'queue-configuration', routing: 'queue-configuration' }[deepLink.parameters.section ?? ''];
  $effect(() => {
    if (sectionTarget) requestAnimationFrame(() => document.getElementById(sectionTarget)?.scrollIntoView({ block: 'center' }));
  });
  const billing = queue === 'billing';
  const stuck = billing || deepLink.parameters.pollers === 'none';
  const versioned = queue === 'orders';
  const kind = queue.endsWith('-nexus') ? 'Nexus task queue' : 'Workflow task queue';
  // A poller's identity is shared by both lab workers; its build says which one it is.
  const workerFor = (build: string) => workers.find((item) => item.identity === 'worker@lab' && item.build === build)?.key ?? '';
  const rows = pollers.map((item, index) => ({ ...item, id: String(index), worker: workerFor(item.build) }));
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
</script>

<PageHeader headingLevel={1} title={queue} description={`${kind}. Example.`} />

<div class="detail">
  <div class="content">
    <div id="queue-statistics" class="anchor">
    {#if stuck}
      <Spotlight value={billing ? '1,240 tasks waiting, no pollers' : 'Tasks waiting, no pollers'} status="danger" statusLabel="Stuck">
        {#snippet caveat()}{billing ? 'Backlog is approximate, as the server reports it; nothing has polled for 3 min' : 'Nothing is polling, so open runs on this queue make no progress until a worker starts'}{/snippet}
      </Spotlight>
    {:else}
      <div class="focal">
        <Spotlight value="Pollers keep up" status="online" statusLabel="Healthy" />
        <Text variant="caption">No backlog; {pollers.length} workers polled in the last few seconds</Text>
      </div>
    {/if}
    </div>

    <div id="queue-pollers" class="anchor">
    {#if billing}
      <Section title="Who polls it" level={2}>
        <p class="lead">Nothing is polling billing. Its last poller, <Link href={href('workers', { worker: 'billing-7' })}><code>billing-7</code></Link>, stopped sending heartbeats 3 min ago. These are the pollers on <Link href={href('task-queue', { queue: 'orders' })}><code>orders</code></Link>, for comparison.</p>
        {@render table('Pollers on orders')}
      </Section>
    {:else if !stuck}
      <Section title="Who polls it" level={2}>{@render table(`Pollers on ${queue}`)}</Section>
    {/if}
    </div>

    <Section title="Diagnose capacity" level={2} description="Bounded observations of this queue, explained. Example reports.">
      {#key queue + diagnosisInput.taskType + diagnosisInput.interval + diagnosisInput.fromExplain}
        <QueueDiagnosis {queue} {telemetryHost} initial={diagnosisInput} />
      {/key}
    </Section>

    <Section title="Telemetry" level={2} description="From a metrics source the host installs. Not part of Temporal.">
      <QueueTelemetry {queue} host={telemetryHost} />
    </Section>

    <Section title="Worker fleet" level={2} description="Scale the Workers that poll this queue, where the host allows it.">
      <FleetScaling {queue} installed={fleetInstalled} />
    </Section>

    <Collapsible variant="flat" trigger="Example controls: what this host has installed">
      <div class="examples">
        <Text variant="caption" as="p">These controls exist only in this prototype. They stand in for what the host configures.</Text>
        <Select id="telemetry-host" bind:value={telemetryHost} label="Telemetry" options={telemetryHosts} />
        <Toggle id="fleet-installed" label="A Worker fleet is connected" bind:checked={fleetInstalled} />
      </div>
    </Collapsible>
  </div>
  <aside class="rail anchor" id="queue-configuration" aria-label="Configuration and routing">
    <DescriptionList
      stack
      items={[
        ...routing,
        { term: 'Rate limit', definition: { type: 'empty', label: 'None configured' } },
        { term: 'Fairness', definition: 'Off' },
        { term: 'Partitions', definition: '4 read, 4 write' },
      ]}
    />
  </aside>
</div>

{#snippet table(caption: string)}
  <FitTable
    {caption}
    columns={[
      { key: 'identity', label: 'Worker identity', rowHeader: true, custom: true },
      { key: 'build', label: 'Build', custom: true },
      { key: 'lastAccess', label: 'Last poll' },
      { key: 'ratePerSecond', label: 'Rate limit per second' },
    ]}
    {rows}
  >
    {#snippet cell({ row, key, value })}
      {#if key === 'identity'}
        <Link href={href('workers', { worker: String(row.worker) })}><code>{String(value)}</code></Link>
      {:else}
        <Link href={buildHref(String(value))}><Badge size="sm" monospace>{String(value)}</Badge></Link>
      {/if}
    {/snippet}
  </FitTable>
{/snippet}

<style>
  /* A Spotlight's caveat is drawn as a caution; plain context sits under it as a caption instead. */
  .focal { display: grid; gap: var(--cinder-space-2); }
  .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 16rem); gap: var(--cinder-space-7); align-items: start; }
  .content { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  .rail { display: grid; gap: var(--cinder-space-4); }
  .examples { display: grid; gap: var(--cinder-space-3); justify-items: start; }
  .lead { margin: 0 0 var(--cinder-space-4); color: var(--cinder-text-muted); }
  code { font-family: var(--cinder-font-mono); }
  @media (max-width: 1100px) { .detail { grid-template-columns: minmax(0, 1fr); } }
</style>

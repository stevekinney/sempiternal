<script lang="ts">
  // `task-queue.diagnose`: bounded observations of one queue, explained as findings that each cite a
  // sample and an evidence section. It is a read. Nothing here proves why a backlog exists, and a
  // value Temporal did not report is never drawn as zero.
  import FitTable from './fit-table.svelte';
  import QueueTelemetry from './queue-telemetry.svelte';
  import { Badge, Button, Callout, CodeBlock, Collapsible, DescriptionList, InlineLoading, Link, NumberInput, Section, Segment, SegmentedControl, Select, Text } from '@lostgradient/cinder';
  import { buildHref, href } from '../links';
  import { deepLink } from '../state.svelte';
  import {
    clock,
    diagnose,
    findingTitle,
    percent,
    scenarios,
    slotsByWorker,
    targetText,
    unavailableText,
    type Finding,
    type FindingCode,
    type Observation,
    type Row,
    type Sample,
    type Scenario,
    type Selection,
    type TelemetryHost,
  } from '../sample-capacity';

  let {
    queue,
    telemetryHost,
    initial = {},
  }: {
    queue: string;
    telemetryHost: TelemetryHost;
    /** What a link supplied: the task type, the interval, and whether it came from `workflow.explain`. */
    initial?: { taskType?: string; interval?: number; fromExplain?: boolean };
  } = $props();

  const startSelection = (): Selection => (initial.taskType === 'workflow' || initial.taskType === 'activity' || initial.taskType === 'nexus' ? initial.taskType : queue.endsWith('-nexus') ? 'nexus' : 'both');
  let selection = $state<Selection>(startSelection());
  let sampling = $state<'snapshot' | 'two'>((initial.interval ?? 0) > 0 ? 'two' : 'snapshot');
  let interval = $state<number | null>((initial.interval ?? 0) > 0 ? initial.interval! : 6000);
  let scenario = $state<Scenario>(queue === 'billing' || deepLink.parameters.pollers === 'none' ? 'stuck' : 'saturated');
  let phase = $state<'idle' | 'first' | 'wait'>('idle');
  let ran = $state<{ selection: Selection; interval: number; scenario: Scenario; host: TelemetryHost } | null>(null);
  const timers: ReturnType<typeof setTimeout>[] = [];
  $effect(() => () => timers.forEach(clearTimeout));

  const intervalError = $derived.by(() => {
    if (sampling === 'snapshot') return undefined;
    if (interval === null) return 'Enter the time between the two samples, in milliseconds.';
    if (!Number.isInteger(interval) || interval < 100 || interval > 10_000) return 'Use a whole number from 100 to 10,000 milliseconds.';
    return undefined;
  });
  const chosenInterval = $derived(sampling === 'snapshot' ? 0 : (interval ?? 0));

  function run() {
    if (intervalError) return;
    const request = { selection, interval: chosenInterval, scenario, host: telemetryHost };
    phase = 'first';
    ran = null;
    timers.push(
      setTimeout(() => {
        if (request.interval > 0) {
          phase = 'wait';
          timers.push(setTimeout(finish, Math.min(request.interval, 900)));
        } else finish();
      }, 350),
    );
    function finish() {
      phase = 'idle';
      ran = request;
    }
  }
  // A link that came from the explanation reads at once: it is a read, and its input is already exact.
  if (initial.fromExplain) run();

  const outcome = $derived(ran ? diagnose(queue, ran.selection, ran.interval, ran.scenario, ran.host) : null);
  const explainInput = $derived(JSON.stringify({ queue: { kind: 'task-queue', connectionId: 'local', namespace: 'default', taskQueue: queue }, taskType: 'workflow', sampleIntervalMs: 0 }, null, 2));

  const typeName = { workflow: 'Workflow task queue', activity: 'Activity task queue', nexus: 'Nexus task queue' } as const;
  const tone: Record<FindingCode, 'danger' | 'warning' | 'neutral'> = {
    'no-recent-pollers': 'danger',
    'backlog-growing': 'warning',
    'backlog-aging': 'warning',
    'rate-limit-configured': 'neutral',
    'rate-limit-active': 'warning',
    'routed-build-no-pollers': 'warning',
    'insufficient-evidence': 'neutral',
    'slots-exhausted': 'warning',
    'resource-limit-reached': 'warning',
    'downstream-latency-limit-exceeded': 'warning',
  };
  const evidenceText = (row: Row, evidence: Finding['evidence'][number]) => `Sample ${evidence.sample}, ${clock(row.samples[evidence.sample].observedAt)}, ${evidence.section}`;

  function show<Data>(found: Observation<Data>, text: (data: Data) => string): string {
    if (found.state === 'reported') return text(found.data);
    return found.state === 'unreported' ? 'Not reported by the server' : unavailableText(found.code);
  }
  const sources = { api: 'set through the API', worker: 'set by a Worker', system: 'a system default', unknown: 'source unknown' } as const;
  function observationRows(row: Row) {
    const measures: [string, (sample: Sample) => string][] = [
      ['Approximate backlog', (sample) => show(sample.statistics, (data) => `${data.backlog} tasks`)],
      ['Age of the oldest task', (sample) => show(sample.statistics, (data) => data.age ?? 'No age reported')],
      ['Tasks added per second', (sample) => show(sample.statistics, (data) => String(data.added))],
      ['Tasks dispatched per second', (sample) => show(sample.statistics, (data) => String(data.dispatched))],
      ['Limit configured', (sample) => show(sample.configuration, (data) => (data.configured === undefined ? 'None configured' : `${data.configured} tasks per second, ${sources[data.source ?? 'unknown']}`))],
      ['Rate limiting active now', (sample) => show(sample.statistics, (data) => (data.rateLimitingActive ? 'Yes, Temporal reported it' : 'No'))],
      ['Recent pollers', (sample) => show(sample.pollers, (data) => `${data.count}, ${data.versionKnown} with a known version`)],
      ['Routing, current', (sample) => show(sample.routing, (data) => targetText(data.current))],
      ['Routing, ramp', (sample) => show(sample.routing, (data) => (data.ramp.type === 'inactive' ? 'No ramp' : `${targetText(data.ramp.target)} at ${data.ramp.percentage}%`))],
    ];
    return measures.map(([measure, read], index) => ({ id: String(index), measure, ...Object.fromEntries(row.samples.map((sample, position) => [`s${position}`, read(sample)])) }));
  }
  const sampleColumns = (row: Row) => row.samples.map((sample, position) => ({ key: `s${position}`, label: `Sample ${position}, ${clock(sample.observedAt)}` }));
  const same = (row: Row) => row.samples.length === 2 && JSON.stringify(row.samples[0].statistics) === JSON.stringify(row.samples[1].statistics);
  const versionRows = (sample: Sample) => (sample.versions.state === 'reported' ? sample.versions.data.map((entry, index) => ({ id: String(index), version: targetText(entry.target), pollers: String(entry.count), unknown: entry.unknown ? `${entry.unknown} poller${entry.unknown === 1 ? '' : 's'} without version metadata` : 'None' })) : []);
  const deniedCode = (row: Row) => (row.samples[0].statistics.state === 'unavailable' ? row.samples[0].statistics.code : undefined);
  const workerLink = (key: string) => (slotsByWorker[key] ? href('workers', { worker: key }) : undefined);
  const count = (value: number | undefined, absent: string) => (value === undefined ? absent : String(value));
</script>

<div class="diagnosis">
  {#if initial.fromExplain}
    <Callout variant="neutral" title="Opened from the run's explanation">
      <code>workflow.explain</code> identified this queue and supplied the exact input below, so the snapshot ran at once. Changing the controls asks a different question.
      <Collapsible variant="flat" trigger="The input it supplied">
        <CodeBlock code={explainInput} language="json" />
      </Collapsible>
    </Callout>
  {/if}

  <div class="controls">
    <SegmentedControl id="diagnose-type" label="Task types" bind:value={selection} overflow="select">
      <Segment value="both">Workflow and Activity</Segment>
      <Segment value="workflow">Workflow</Segment>
      <Segment value="activity">Activity</Segment>
      <Segment value="nexus">Nexus</Segment>
    </SegmentedControl>
    <SegmentedControl id="diagnose-sampling" label="Observations" bind:value={sampling}>
      <Segment value="snapshot">One snapshot</Segment>
      <Segment value="two">Two samples</Segment>
    </SegmentedControl>
    {#if sampling === 'two'}
      <NumberInput id="diagnose-interval" label="Time between samples, milliseconds" description="From 100 to 10,000." min={100} max={10000} step={100} value={interval} onValueChange={(next) => (interval = next)} error={intervalError} />
    {/if}
    <div><Button label="Diagnose this queue" onclick={run} disabled={phase !== 'idle'} /></div>
  </div>
  <Text variant="caption" as="p">A read: nothing changes. The default report covers the Workflow and Activity queues separately and needs access to the Workflow queue. Nexus is read only when you pick it.</Text>

  {#if phase === 'first'}
    <InlineLoading status="active" description="Reading sample 0" />
  {:else if phase === 'wait'}
    <InlineLoading status="active" description={`Waiting ${chosenInterval.toLocaleString('en-US')} ms, then reading sample 1`} />
  {/if}

  {#if outcome && !outcome.ok}
    <Callout variant="danger" title="The diagnosis did not finish">
      {outcome.message} No partial report is shown, because the gateway returns a diagnosis only when it can state every row. Read one task type at a time, or try again. <code class="error-code">{outcome.code}</code>
    </Callout>
  {:else if outcome?.ok}
    {@const report = outcome.report}
    <div class="summary">
      <Text variant="h4" as="h3">What the observations say</Text>
      <Text as="p">{report.summary}</Text>
      <Text variant="caption" as="p">Read at {clock(report.observedAt)} from <code>task-queue.diagnose</code>. A finding says what Temporal reported; it does not prove why. Samples are numbered from 0.</Text>
    </div>

    {#each report.rows as row (row.taskType)}
      {@const denied = deniedCode(row)}
      <Section title={typeName[row.taskType]} level={3} description={`${row.samples.length === 1 ? 'One snapshot' : 'Two samples'}, ${row.findings.length} ${row.findings.length === 1 ? 'finding' : 'findings'}`}>
        <div class="row">
          {#if denied}
            <Callout variant="warning" title={`This connection may not read the ${row.taskType} queue`}>
              {denied}. Every observation below is unavailable, not zero, and no Worker Registry or telemetry was read for it. The other task types in this report are unaffected.
            </Callout>
          {/if}

          {#if row.samples.length === 2}
            <Callout variant="neutral" title={same(row) ? 'The two samples have the same statistics' : 'Two samples, a short window'}>
              Temporal may cache approximate statistics, so a pair that does not change cannot show the backlog is steady, and a pair that does change shows only those two moments.
            </Callout>
          {/if}

          <ul class="findings" aria-label={`Findings, ${row.taskType}`}>
            {#each row.findings as finding (finding.code + finding.summary)}
              <li>
                <div class="head"><Badge size="sm" variant={tone[finding.code]}>{findingTitle[finding.code]}</Badge></div>
                <Text as="p">{finding.summary}</Text>
                <Text variant="caption" as="p">Evidence: {finding.evidence.map((item) => evidenceText(row, item)).join('; ')}</Text>
                {#if finding.nextCheck}<Text variant="caption" as="p">Next check: {finding.nextCheck}</Text>{/if}
              </li>
            {/each}
          </ul>

          <Collapsible variant="flat" trigger={`The observations behind these findings, ${row.taskType}`}>
            <div class="row">
          <FitTable caption={`Observations, ${row.taskType}`} columns={[{ key: 'measure', label: 'Observation', rowHeader: true }, ...sampleColumns(row)]} rows={observationRows(row)} />
          <Text variant="caption" as="p">Pollers are recent observations, not a guarantee that a Worker is alive now. A limit that is configured and rate limiting that is active are separate facts.</Text>

          {#if row.samples[row.samples.length - 1].versions.state === 'reported'}
            <FitTable caption={`Routed versions, ${row.taskType}`} columns={[{ key: 'version', label: 'Routed version', rowHeader: true }, { key: 'pollers', label: 'Recent pollers with this version' }, { key: 'unknown', label: 'Pollers with no version metadata' }]} rows={versionRows(row.samples[row.samples.length - 1])} />
          {:else}
            <Text variant="caption" as="p">Routed versions: {show(row.samples[row.samples.length - 1].versions, () => '')}.</Text>
          {/if}

          <div class="block">
            <Text variant="h4" as="h4">Telemetry</Text>
            {#if row.telemetry}
              <QueueTelemetry {queue} host={telemetryHost} observation={row.telemetry} taskType={row.taskType} windowSeconds={60} windowEnd={row.samples[row.samples.length - 1].observedAt} />
            {:else if denied}
              <Text variant="caption" as="p">Not read, because the queue itself was refused.</Text>
            {:else}
              <Text variant="caption" as="p">This report carries no telemetry. No metrics source is installed here, so it makes no finding about slots, CPU, memory or downstream latency.</Text>
            {/if}
          </div>

          <div class="block">
            <Text variant="h4" as="h4">Worker Registry</Text>
            {#if !row.workers}
              <Text variant="caption" as="p">Not read for this row.</Text>
            {:else if row.workers.state === 'unavailable'}
              <Text as="p">{unavailableText(row.workers.code)}. The Worker Registry could not be read, so there are no per-Worker slot counts. That is not the same as no Workers.</Text>
            {:else if row.workers.state === 'unreported'}
              <Text as="p">The server reports no Worker Registry data for this queue.</Text>
            {:else}
              {@const workers = row.workers.data}
              <Text variant="caption" as="p">At most ten Workers are read. Slot counts, CPU and memory belong to one Worker's last heartbeat for this task type, not to the whole fleet.</Text>
              {#if workers.entries.length}
                <FitTable
                  caption={`Workers, ${row.taskType}`}
                  columns={[{ key: 'worker', label: 'Worker', rowHeader: true, custom: true }, { key: 'status', label: 'Status' }, { key: 'heartbeat', label: 'Heartbeat at' }, { key: 'used', label: 'Slots in use' }, { key: 'available', label: 'Slots available' }, { key: 'resources', label: 'CPU and memory' }]}
                  rows={workers.entries.map((entry) => ({
                    id: entry.workerInstanceKey,
                    worker: entry.workerInstanceKey,
                    status: entry.status,
                    heartbeat: entry.heartbeatTime === undefined ? (entry.detailUnavailable ? `Unavailable: ${entry.detailUnavailable}` : 'Not reported') : clock(entry.heartbeatTime),
                    used: entry.detailUnavailable ? `Unavailable: ${entry.detailUnavailable}` : count(entry.slotsUsed, 'Not reported'),
                    available: entry.detailUnavailable ? `Unavailable: ${entry.detailUnavailable}` : count(entry.slotsAvailable, 'Not reported'),
                    resources: entry.detailUnavailable ? `Unavailable: ${entry.detailUnavailable}` : entry.cpuUtilization === undefined && entry.memoryUtilization === undefined ? 'Not reported' : `${entry.cpuUtilization === undefined ? 'CPU not reported' : `CPU ${percent(entry.cpuUtilization)}`}, ${entry.memoryUtilization === undefined ? 'memory not reported' : `memory ${percent(entry.memoryUtilization)}`}`,
                  }))}
                >
                  {#snippet cell({ row: entry, value })}
                    {@const link = workerLink(String(entry.worker))}
                    {#if link}<Link href={link}><code>{String(value)}</code></Link>{:else}<code>{String(value)}</code>{/if}
                  {/snippet}
                </FitTable>
              {:else}
                <Text as="p">The Worker Registry lists no Workers for this queue.</Text>
              {/if}
              {#if workers.hasMore}<Text variant="caption" as="p">More Workers poll this queue than the ten read, so this list is not complete.</Text>{/if}
            {/if}
          </div>
            </div>
          </Collapsible>
        </div>
      </Section>
    {/each}

    <Collapsible variant="flat" trigger={`Follow-up reads the report suggests (${report.followUps.length})`}>
      <div class="follow">
        <Text variant="caption" as="p">Each is a typed call you can make under your own authorization. They are suggestions from the observations, and none of them is run for you.</Text>
        <ul class="links">
          {#each report.followUps as item, index (index)}
            <li>
              {#if item.operation === 'task-queue.section'}
                <code>task-queue.section</code> <Link href={href('task-queue', { queue, taskType: item.taskType, section: item.section })}>Read {item.section}, {item.taskType}</Link>
              {:else if item.operation === 'worker.describe'}
                <code>worker.describe</code>
                {#if workerLink(item.workerInstanceKey)}<Link href={workerLink(item.workerInstanceKey)!}>Describe <code>{item.workerInstanceKey}</code></Link>{:else}Describe <code>{item.workerInstanceKey}</code>{/if}
              {:else}
                <code>deployment.describe-version</code>
                {#if item.deployment === 'orders'}<Link href={buildHref(item.buildId)}>Describe <code>{item.deployment}/{item.buildId}</code></Link>{:else}Describe <code>{item.deployment}/{item.buildId}</code>, with its queue statistics. This prototype has no page for this deployment.{/if}
              {/if}
            </li>
          {/each}
        </ul>
      </div>
    </Collapsible>
  {:else if phase === 'idle'}
    <Text as="p">Diagnose the queue to see what Temporal reports about its backlog, its pollers and its limits, with each finding tied to the observation behind it.</Text>
  {/if}

  <Collapsible variant="flat" trigger="Example controls: try the other reports">
    <div class="examples">
      <Text variant="caption" as="p">These controls exist only in this prototype. They stand in for what a real queue and host return.</Text>
      <Select id="diagnose-example" bind:value={scenario} label="The report is" options={scenarios} />
      <Text variant="caption" as="p">Run the diagnosis again to see it. Telemetry follows the host setting under the page's example controls.</Text>
    </div>
  </Collapsible>
</div>

<style>
  .diagnosis { display: grid; gap: var(--cinder-space-4); }
  .controls { display: flex; flex-wrap: wrap; gap: var(--cinder-space-5); align-items: end; min-inline-size: 0; max-inline-size: 100%; }
  .controls > :global(*) { min-inline-size: 0; max-inline-size: 100%; }
  .summary, .block, .follow, .row, .examples { display: grid; gap: var(--cinder-space-3); min-inline-size: 0; }
  .row { gap: var(--cinder-space-5); }
  .examples { justify-items: start; }
  .findings { list-style: none; margin: 0; padding: 0; display: grid; }
  .findings li { display: grid; gap: var(--cinder-space-1); padding-block: var(--cinder-space-3); border-block-start: 1px solid var(--cinder-border-faint); justify-items: start; }
  .findings li:first-child { border-block-start: 0; padding-block-start: 0; }
  .links { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--cinder-space-2); }
  code { font-family: var(--cinder-font-mono); }
</style>

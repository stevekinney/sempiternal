<script lang="ts">
  // `task-queue.diagnose`: bounded observations of one queue, explained as findings that each cite a
  // sample and an evidence section. It is a read. Nothing here proves why a backlog exists, and a
  // value Temporal did not report is never drawn as zero.
  import FitTable from './fit-table.svelte';
  import QueueTelemetry from './queue-telemetry.svelte';
  import { Badge, Button, Callout, CodeBlock, Collapsible, InlineLoading, Link, NumberInput, Section, Segment, SegmentedControl, Select, Text } from '@lostgradient/cinder';
  import ExampleControls from './example-controls.svelte';
  import { buildHref, href } from '../links';
  import { deepLink } from '../state.svelte';
  import {
    clock,
    diagnose,
    findingTitle,
    percent,
    reasonText,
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
    pageTaskType = 'workflow',
  }: {
    queue: string;
    telemetryHost: TelemetryHost;
    /** What a link supplied: the task type, the interval, and whether it came from `workflow.explain`. */
    initial?: { taskType?: string; interval?: number; fromExplain?: boolean };
    /** The task type the page is about. The diagnosis reads that queue unless the person chooses another. */
    pageTaskType?: 'workflow' | 'activity';
  } = $props();

  const startSelection = (): Selection => (initial.taskType === 'workflow' || initial.taskType === 'activity' || initial.taskType === 'nexus' ? initial.taskType : queue.endsWith('-nexus') ? 'nexus' : pageTaskType);
  let selection = $state<Selection>(startSelection());
  let sampling = $state<'snapshot' | 'two'>((initial.interval ?? 0) > 0 ? 'two' : 'snapshot');
  let interval = $state<number | null>((initial.interval ?? 0) > 0 ? initial.interval! : 6000);
  let scenario = $state<Scenario>(scenarios.some((item) => item.value === deepLink.parameters.report) ? (deepLink.parameters.report as Scenario) : queue === 'billing' || deepLink.parameters.pollers === 'none' ? 'stuck' : 'saturated');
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

  const typeName = { workflow: 'Workflow', activity: 'Activity', nexus: 'Nexus' } as const;
  const rank: Record<'danger' | 'warning' | 'neutral', number> = { danger: 0, warning: 1, neutral: 2 };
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
  const evidenceText = (row: Row, evidence: Finding['evidence'][number]) => `Sample ${evidence.sample}, ${evidence.section}`;
  /** Findings in the order to read them: the ones that need action first. */
  const ordered = (row: Row) => [...row.findings].sort((a, b) => rank[tone[a.code]] - rank[tone[b.code]]);
  const counts = (row: Row) => {
    const found = ordered(row).map((item) => tone[item.code]);
    const attention = found.filter((item) => item !== 'neutral').length;
    const context = found.length - attention;
    return [attention ? `${attention} to act on` : '', context ? `${context} for context` : ''].filter(Boolean).join(', ') || 'No findings';
  };
  /** Any row read twice: said once, above the rows. */
  const anyTwo = $derived(outcome?.ok ? outcome.report.rows.some((row) => row.samples.length === 2) : false);
  const anySame = $derived(outcome?.ok ? outcome.report.rows.some((row) => same(row)) : false);

  function show<Data>(found: Observation<Data>, text: (data: Data) => string): string {
    if (found.state === 'reported') return text(found.data);
    return found.state === 'unreported' ? 'Not reported by the server' : 'Unavailable';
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
  const deniedFirst = (row: Row) => {
    for (const sample of row.samples) for (const entry of Object.values(sample)) if (entry && typeof entry === 'object' && 'state' in entry && (entry as { state: string }).state === 'unavailable') return (entry as unknown as { code: string }).code;
    return '';
  };
  const count = (value: number | undefined, absent: string) => (value === undefined ? absent : String(value));
</script>

<ExampleControls>
  <Select id="diagnose-example" size="sm" bind:value={scenario} label="Example: the report is" options={scenarios} />
</ExampleControls>

<div class="diagnosis">
  {#if initial.fromExplain}
    <Callout variant="neutral" title="Opened from the run's explanation">
      <code>workflow.explain</code> identified this queue and supplied the exact input, so the snapshot ran at once. Changing the controls asks a different question.
      <Collapsible variant="flat" trigger="The input it supplied">
        <CodeBlock code={explainInput} language="json" />
      </Collapsible>
    </Callout>
  {/if}

  <div class="controls">
    <SegmentedControl id="diagnose-type" label="Task types" bind:value={selection} overflow="select">
      <Segment value="workflow">Workflow</Segment>
      <Segment value="activity">Activity</Segment>
      <Segment value="both">Workflow and Activity</Segment>
      <Segment value="nexus">Nexus</Segment>
    </SegmentedControl>
    <SegmentedControl id="diagnose-sampling" label="Observations" bind:value={sampling}>
      <Segment value="snapshot">One snapshot</Segment>
      <Segment value="two">Two samples</Segment>
    </SegmentedControl>
    {#if sampling === 'two'}
      <div class="interval"><NumberInput id="diagnose-interval" label="Time between samples, milliseconds" description="From 100 to 10,000." min={100} max={10000} step={100} value={interval} onValueChange={(next) => (interval = next)} error={intervalError} /></div>
    {/if}
    <div><Button variant="secondary" size="md" label="Diagnose this queue" onclick={run} disabled={phase !== 'idle'} /></div>
  </div>

  {#if phase === 'first'}
    <InlineLoading status="active" description="Reading sample 0" />
  {:else if phase === 'wait'}
    <InlineLoading status="active" description={`Waiting ${chosenInterval.toLocaleString('en-US')} ms, then reading sample 1`} />
  {/if}

  {#if outcome && !outcome.ok}
    <Callout variant="danger" title="The diagnosis did not finish">
      {outcome.message} No partial report is shown, because the gateway returns a diagnosis only when it can state every row. Read one task type at a time, or try again.{' '}<code class="error-code">{outcome.code}</code>
    </Callout>
  {:else if outcome?.ok}
    {@const report = outcome.report}
    <Text variant="caption" as="p">Read at {clock(report.observedAt)} UTC. A finding says what Temporal reported; it does not prove why.{#if anyTwo} Two samples are a short window, and Temporal may cache approximate statistics{#if anySame}, so a pair that does not change cannot show the backlog is steady{/if}.{/if}</Text>

    {#each report.rows as row (row.taskType)}
      {@const denied = deniedCode(row)}
      <Section title={typeName[row.taskType]} level={3} description={`${row.taskType !== pageTaskType ? `For the ${typeName[row.taskType]} queue, not this page's ${typeName[pageTaskType]} queue. ` : ''}${row.samples.length === 1 ? 'One snapshot' : 'Two samples'}. ${counts(row)}.`}>
        <div class="row">
          {#if denied}
            <Callout variant="warning" title={`This connection may not read the ${row.taskType} queue`}>
              Nothing about it was read, so there are no observations, telemetry or workers for it. The other task types are unaffected.{' '}<code class="error-code">{denied}</code>
            </Callout>
          {:else}
            <ul class="findings" aria-label={`Findings, ${row.taskType}`}>
              {#each ordered(row) as finding (finding.code + finding.summary)}
                <li>
                  <p class="finding"><Badge size="sm" variant={tone[finding.code]}>{findingTitle[finding.code]}</Badge> <span>{finding.summary}</span></p>
                  <Collapsible variant="flat" trigger="Evidence and next check">
                    <div class="evidence">
                      <Text variant="caption" as="p">{finding.evidence.map((item) => evidenceText(row, item)).join('; ')}</Text>
                      {#if finding.nextCheck}<Text variant="caption" as="p">Next check: {finding.nextCheck}</Text>{/if}
                    </div>
                  </Collapsible>
                </li>
              {/each}
            </ul>

            <Collapsible variant="flat" trigger={`The observations behind these findings, ${row.taskType}`}>
              <div class="row">
                <FitTable touchLinks caption={`Observations, ${row.taskType}`} columns={[{ key: 'measure', label: 'Observation', rowHeader: true, plain: true, custom: true }, ...sampleColumns(row).map((column) => ({ ...column, custom: true }))]} rows={observationRows(row)}>
                  {#snippet cell({ key, value })}{#if String(value) === 'Unavailable' || String(value) === 'Not reported by the server'}<span class="muted">{String(value)}</span>{:else if key === 'measure'}{String(value)}{:else}{String(value)}{/if}{/snippet}
                </FitTable>
                {#if row.samples.some((sample) => Object.values(sample).some((entry) => typeof entry === 'object' && entry && 'state' in entry && (entry as { state: string }).state === 'unavailable'))}
                  <Text variant="caption" as="p">Unavailable: {reasonText(deniedFirst(row))}.{' '}<code class="error-code">{deniedFirst(row)}</code></Text>
                {/if}
                <Text variant="caption" as="p">Pollers are recent observations, not a guarantee that a Worker is alive now.</Text>

                {#if row.samples[row.samples.length - 1].versions.state === 'reported'}
                  <FitTable touchLinks caption={`Routed versions, ${row.taskType}`} columns={[{ key: 'version', label: 'Routed version', rowHeader: true }, { key: 'pollers', label: 'Recent pollers with this version' }, { key: 'unknown', label: 'Pollers with no version metadata' }]} rows={versionRows(row.samples[row.samples.length - 1])} />
                {:else}
                  <Text variant="caption" as="p">Routed versions: {show(row.samples[row.samples.length - 1].versions, () => '')}.</Text>
                {/if}

                <div class="block">
                  <Text variant="h4" as="h4">Telemetry</Text>
                  {#if row.telemetry}
                    <QueueTelemetry {queue} host={telemetryHost} observation={row.telemetry} taskType={row.taskType} windowSeconds={60} windowEnd={row.samples[row.samples.length - 1].observedAt} />
                  {:else}
                    <Text variant="caption" as="p">No metrics source is installed here, so this report makes no finding about slots, CPU, memory or downstream latency.</Text>
                  {/if}
                </div>

                <div class="block">
                  <Text variant="h4" as="h4">Worker Registry</Text>
                  {#if !row.workers}
                    <Text variant="caption" as="p">Not read for this row.</Text>
                  {:else if row.workers.state === 'unavailable'}
                    <Text as="p">{reasonText(row.workers.code)}, so there are no per-Worker slot counts. That is not the same as no Workers.{' '}<code class="error-code">{row.workers.code}</code></Text>
                  {:else if row.workers.state === 'unreported'}
                    <Text as="p">The server reports no Worker Registry data for this queue.</Text>
                  {:else}
                    {@const workers = row.workers.data}
                    {#if workers.entries.length}
                      <FitTable touchLinks
                        caption={`Workers, ${row.taskType}`}
                        columns={[{ key: 'worker', label: 'Worker', rowHeader: true, custom: true }, { key: 'status', label: 'Status' }, { key: 'heartbeat', label: 'Heartbeat at', custom: true }, { key: 'used', label: 'Slots in use', custom: true }, { key: 'available', label: 'Slots available', custom: true }, { key: 'resources', label: 'CPU and memory', custom: true }]}
                        rows={workers.entries.map((entry) => ({
                          id: entry.workerInstanceKey,
                          worker: entry.workerInstanceKey,
                          status: entry.status,
                          heartbeat: entry.heartbeatTime === undefined ? (entry.detailUnavailable ? 'Unavailable' : 'Not reported') : clock(entry.heartbeatTime),
                          used: entry.detailUnavailable ? 'Unavailable' : count(entry.slotsUsed, 'Not reported'),
                          available: entry.detailUnavailable ? 'Unavailable' : count(entry.slotsAvailable, 'Not reported'),
                          resources: entry.detailUnavailable ? 'Unavailable' : entry.cpuUtilization === undefined && entry.memoryUtilization === undefined ? 'Not reported' : `${entry.cpuUtilization === undefined ? 'CPU not reported' : `CPU ${percent(entry.cpuUtilization)}`}, ${entry.memoryUtilization === undefined ? 'memory not reported' : `memory ${percent(entry.memoryUtilization)}`}`,
                        }))}
                      >
                        {#snippet cell({ row: entry, key, value })}
                          {@const link = workerLink(String(entry.worker))}
                          {#if key === 'worker'}{#if link}<Link href={link}><code>{String(value)}</code></Link>{:else}<code>{String(value)}</code>{/if}{:else if String(value) === 'Unavailable' || String(value) === 'Not reported'}<span class="muted">{String(value)}</span>{:else}{String(value)}{/if}
                        {/snippet}
                      </FitTable>
                      {#if workers.entries.some((entry) => entry.detailUnavailable)}<Text variant="caption" as="p">Unavailable: {reasonText(workers.entries.find((entry) => entry.detailUnavailable)?.detailUnavailable ?? '')}.{' '}<code class="error-code">{workers.entries.find((entry) => entry.detailUnavailable)?.detailUnavailable}</code></Text>{/if}
                    {:else}
                      <Text as="p">The Worker Registry lists no Workers for this queue.</Text>
                    {/if}
                    <Text variant="caption" as="p">Slots, CPU and memory are one Worker's last heartbeat, not the whole fleet.{#if workers.hasMore} More Workers poll this queue than the ten read, so this list is not complete.{/if}</Text>
                  {/if}
                </div>
              </div>
            </Collapsible>
          {/if}
        </div>
      </Section>
    {/each}

    <Collapsible variant="flat" trigger={`Follow-up reads the report suggests (${report.followUps.length})`}>
      <div class="follow">
        <Text variant="caption" as="p">Each is a typed call you can make under your own authorization. None is run for you.</Text>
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
  {/if}
</div>

<style>
  .diagnosis { display: grid; gap: var(--cinder-space-4); }
  .controls { display: flex; flex-wrap: wrap; gap: var(--cinder-space-5); align-items: end; min-inline-size: 0; max-inline-size: 100%; }
  .controls > :global(*) { min-inline-size: 0; max-inline-size: 100%; }
  .interval { inline-size: 10rem; }
  .block, .follow, .row, .evidence { display: grid; gap: var(--cinder-space-3); min-inline-size: 0; }
  .row { gap: var(--cinder-space-5); }
  .findings { list-style: none; margin: 0; padding: 0; display: grid; }
  .findings li { display: grid; gap: var(--cinder-space-1); padding-block: var(--cinder-space-3); border-block-start: 1px solid var(--cinder-border-faint); justify-items: start; }
  .findings li:first-child { border-block-start: 0; padding-block-start: 0; }
  .finding { margin: 0; display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: baseline; }
  .muted { color: var(--cinder-text-muted); }
  .links { margin: 0; padding: 0; list-style: none; display: grid; gap: var(--cinder-space-2); }
  code { font-family: var(--cinder-font-mono); }
</style>

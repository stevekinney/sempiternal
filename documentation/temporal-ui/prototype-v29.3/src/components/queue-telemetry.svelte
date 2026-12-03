<script lang="ts">
  // `task-queue.telemetry`: what a host-installed metrics source says about one exact queue and task
  // type over a window of at most 60 seconds. Without `observation` it is the page section, which
  // reads the source; with one, it only draws what a diagnosis row already carries.
  import FitTable from './fit-table.svelte';
  import { Badge, Button, Callout, DescriptionList, InlineLoading, Select, Text } from '@lostgradient/cinder';
  import { baseTime, clock, milliseconds, percent, telemetryResult, unavailableText, type Metrics, type Observation, type TaskType, type TelemetryHost } from '../sample-capacity';

  let {
    queue,
    host,
    observation,
    taskType: fixedType,
    windowSeconds: fixedWindow,
    windowEnd: fixedEnd,
  }: {
    queue: string;
    host: TelemetryHost;
    /** A telemetry observation a diagnosis row carries. Leave unset to read the source here. */
    observation?: Observation<Metrics>;
    taskType?: TaskType;
    windowSeconds?: number;
    /** When the window ends, in milliseconds. A diagnosis row's window ends at its last sample. */
    windowEnd?: number;
  } = $props();

  const embedded = $derived(observation !== undefined);
  let chosenType = $state<TaskType>('activity');
  let chosenWindow = $state('30');
  let stage = $state<'idle' | 'reading' | 'done'>('idle');
  let timer: ReturnType<typeof setTimeout>;
  $effect(() => () => clearTimeout(timer));
  const taskType = $derived(fixedType ?? chosenType);
  const windowSeconds = $derived(fixedWindow ?? Number(chosenWindow));
  // Read on its own, the window ends at the example's "now", 9:42:20 PM.
  const endsAt = $derived(fixedEnd ?? baseTime + 10_000);
  const result = $derived(embedded ? observation : telemetryResult(host, taskType, endsAt, taskType === 'activity' && queue !== 'billing'));
  const windowEnd = $derived(clock(endsAt));
  const windowStart = $derived(clock(endsAt - windowSeconds * 1000));

  function read() {
    stage = 'reading';
    timer = setTimeout(() => (stage = 'done'), 450);
  }
  $effect(() => {
    // Reading again is needed when the example host or the question changes.
    host; chosenType; chosenWindow;
    if (!embedded) stage = 'idle';
  });

  type Verdict = { text: string; tone: 'success' | 'warning' | 'neutral' };
  const missing = 'Not reported by this source';
  function rows(metrics: Metrics) {
    const { limits } = metrics;
    const against = (value: number | undefined, limit: number | undefined, above: boolean): Verdict => {
      if (limit === undefined) return { text: 'The host set no limit', tone: 'neutral' };
      if (value === undefined) return { text: 'Cannot compare, no value', tone: 'neutral' };
      const over = above ? value > limit : value >= limit;
      return over ? { text: above ? 'Above the limit' : 'At or above the limit', tone: 'warning' } : { text: 'Below the limit', tone: 'success' };
    };
    const slots: Verdict =
      metrics.availableSlots === undefined || metrics.usedSlots === undefined
        ? { text: 'Cannot tell, one count is missing', tone: 'neutral' }
        : metrics.availableSlots === 0 && metrics.usedSlots > 0
          ? { text: 'Every slot is in use', tone: 'warning' }
          : { text: 'Slots are free', tone: 'success' };
    return [
      { id: 'sts', measure: 'Schedule-to-start latency, 95th percentile', value: metrics.scheduleToStartP95Ms === undefined ? missing : milliseconds(metrics.scheduleToStartP95Ms), limit: 'No limit for this measure', verdict: { text: 'Not compared', tone: 'neutral' } as Verdict },
      { id: 'slots', measure: 'Execution slots', value: metrics.usedSlots === undefined && metrics.availableSlots === undefined ? missing : `${metrics.usedSlots ?? 'used not reported'} used, ${metrics.availableSlots ?? 'available not reported'} available`, limit: 'No limit for this measure', verdict: slots },
      { id: 'cpu', measure: 'Worker CPU', value: metrics.cpuUtilization === undefined ? missing : percent(metrics.cpuUtilization), limit: limits?.cpuUtilization === undefined ? 'Not set' : percent(limits.cpuUtilization), verdict: against(metrics.cpuUtilization, limits?.cpuUtilization, false) },
      { id: 'memory', measure: 'Worker memory', value: metrics.memoryUtilization === undefined ? missing : percent(metrics.memoryUtilization), limit: limits?.memoryUtilization === undefined ? 'Not set' : percent(limits.memoryUtilization), verdict: against(metrics.memoryUtilization, limits?.memoryUtilization, false) },
      { id: 'activity', measure: 'Activity execution time, 95th percentile', value: metrics.activityExecutionP95Ms === undefined ? missing : milliseconds(metrics.activityExecutionP95Ms), limit: 'No limit for this measure', verdict: { text: 'Not compared', tone: 'neutral' } as Verdict },
      { id: 'downstream', measure: 'Downstream latency, 95th percentile', value: metrics.downstreamLatencyP95Ms === undefined ? missing : milliseconds(metrics.downstreamLatencyP95Ms), limit: limits?.downstreamLatencyP95Ms === undefined ? 'Not set' : milliseconds(limits.downstreamLatencyP95Ms), verdict: against(metrics.downstreamLatencyP95Ms, limits?.downstreamLatencyP95Ms, true) },
    ];
  }
</script>

{#snippet outcome(found: Observation<Metrics> | undefined)}
  {#if found === undefined}
    <Callout variant="neutral" title="Telemetry is not installed here">
      Slots, CPU, memory and downstream latency come from a metrics source the host supplies, and this host supplies none. A host enables <code>task-queue.telemetry</code> by returning <code>taskQueueTelemetry</code> from its trusted operator module. Without it, a diagnosis reports no findings that depend on those measures.
    </Callout>
  {:else if found.state === 'unreported'}
    <Callout variant="neutral" title="The source returned no observation">
      The metrics source had nothing for <code>{queue}</code> ({taskType}) between {windowStart} and {windowEnd}. That is not a reading of zero, so no slot, CPU or latency figure is shown.
    </Callout>
  {:else if found.state === 'unavailable'}
    <Callout variant="warning" title={found.code === 'INVALID_RESPONSE' ? 'The source reported a time outside the window' : 'Telemetry could not be read'}>
      {unavailableText(found.code)}.
      {#if found.code === 'INVALID_RESPONSE'}The gateway refuses an observation that is not from the window you asked about, so none of its values are shown.{:else if found.code === 'FORBIDDEN'}Read authorization applies to telemetry separately from the queue itself, so this connection can read the queue and still not this.{/if}
    </Callout>
  {:else}
    {@const metrics = found.data}
    <DescriptionList
      stack
      items={[
        { term: 'Source', definition: metrics.source },
        { term: 'Observed at', definition: `${clock(metrics.observedAt)}, inside the window ${windowStart} to ${windowEnd}` },
        { term: 'Task type', definition: taskType },
      ]}
    />
    <FitTable caption={`Telemetry for ${queue}, ${taskType}`} columns={[{ key: 'measure', label: 'Measure', rowHeader: true }, { key: 'value', label: 'Observed', custom: true }, { key: 'limit', label: 'Host limit' }, { key: 'verdict', label: 'Against the limit', custom: true }]} rows={rows(metrics)}>
      {#snippet cell({ row, key, value })}
        {#if key === 'verdict'}
          {@const verdict = value as Verdict}
          <Badge size="sm" variant={verdict.tone}>{verdict.text}</Badge>
        {:else}
          {@const text = String(value)}
          {#if text === missing}<span class="muted">{text}</span>{:else}{text}{/if}
        {/if}
      {/snippet}
    </FitTable>
    <Text variant="caption" as="p">Limits are the host's own targets, not Temporal settings. Utilization is a ratio from 0 to 1 shown as a percentage. This is one source's observation; it does not show what is behind a backlog.</Text>
  {/if}
{/snippet}

{#if embedded}
  <div class="block">{@render outcome(observation)}</div>
{:else}
  <div class="block">
    {#if host === 'none'}
      {@render outcome(undefined)}
    {:else}
      <div class="ask">
        <Select id="telemetry-task-type" label="Task type" size="sm" bind:value={chosenType} options={[{ value: 'workflow', label: 'Workflow' }, { value: 'activity', label: 'Activity' }, { value: 'nexus', label: 'Nexus' }]} />
        <Select id="telemetry-window" label="Window, ending now" size="sm" bind:value={chosenWindow} options={[{ value: '10', label: 'Last 10 seconds' }, { value: '30', label: 'Last 30 seconds' }, { value: '60', label: 'Last 60 seconds, the longest allowed' }]} />
        <Button variant="secondary" label="Read telemetry" onclick={read} />
      </div>
      {#if stage === 'reading'}
        <InlineLoading status="active" description="Asking the metrics source" />
      {:else if stage === 'done'}
        {@render outcome(result)}
      {:else}
        <Text variant="caption" as="p">A read, nothing changes. The window can be at most 60 seconds, and the source decides what it has for it.</Text>
      {/if}
    {/if}
  </div>
{/if}

<style>
  .block { display: grid; gap: var(--cinder-space-4); }
  .ask { display: flex; flex-wrap: wrap; gap: var(--cinder-space-4); align-items: end; }
  .muted { color: var(--cinder-text-muted); }
  code { font-family: var(--cinder-font-mono); }
</style>

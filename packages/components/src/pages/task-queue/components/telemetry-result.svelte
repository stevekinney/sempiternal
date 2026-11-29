<script lang="ts">
  // What a telemetry observation says, drawn the same way whether it came from the standalone read
  // or rode along in a diagnosis row. A value the source did not give is never drawn as zero, and
  // a time outside the window is refused by the gateway, so none of its values are shown.
  import { Badge, Callout, Text } from '@lostgradient/cinder';
  import ErrorMessage from '../../../components/error-message.svelte';
  import FitTable from '../../../components/fit-table.svelte';
  import { clock, type QueueTaskType } from '../lib/queue-facts.js';
  import {
    missing,
    telemetryRows,
    unavailableText,
    windowWords,
    type TelemetryOutcome,
    type Verdict,
  } from '../lib/telemetry.js';

  let {
    outcome,
    queue,
    taskType,
    period,
  }: {
    /** `undefined` when no metrics source is installed. */
    outcome: TelemetryOutcome | undefined;
    queue: string;
    taskType: QueueTaskType;
    period: { from: number; to: number };
  } = $props();
</script>

{#if outcome === undefined}
  <div data-telemetry-state="not-installed">
    <Callout variant="neutral" title="Telemetry is not installed here">
      Slots, CPU, memory and downstream latency come from a metrics source the
      host supplies, and this host supplies none. A host enables
      <code>task-queue.telemetry</code> by returning
      <code>taskQueueTelemetry</code> from its trusted operator module. Without it,
      a diagnosis reports no findings that depend on those measures.
    </Callout>
  </div>
{:else if outcome.kind === 'unreported'}
  <div data-telemetry-state="unreported">
    <Callout variant="neutral" title="The source returned no observation">
      The metrics source had nothing for <code>{queue}</code>
      ({taskType}) between {windowWords(period)}. That is not a reading of zero,
      so no slot, CPU or latency figure is shown.
    </Callout>
  </div>
{:else if outcome.kind === 'unavailable'}
  <div data-telemetry-state="unavailable" data-error-code={outcome.code}>
    <Callout
      variant="warning"
      title={outcome.code === 'INVALID_RESPONSE'
        ? 'The source reported a time outside the window'
        : 'Telemetry could not be read'}
    >
      {unavailableText(outcome.code)}.
      {#if outcome.code === 'INVALID_RESPONSE'}The gateway refuses an
        observation that is not from the window you asked about, so none of its
        values are shown.{:else if outcome.code === 'FORBIDDEN'}Read
        authorization applies to telemetry separately from the queue itself, so
        this connection can read the queue and still not this.{/if}
    </Callout>
  </div>
{:else if outcome.kind === 'failed'}
  <div data-telemetry-state="failed" data-error-code={outcome.error.code}>
    <Callout variant="warning" title="Telemetry could not be read">
      <ErrorMessage message={outcome.error.message} code={outcome.error.code} />
    </Callout>
  </div>
{:else}
  <div class="reported" data-telemetry-state="reported">
    <Text variant="caption" as="p">
      {outcome.metrics.source}, observed {clock(outcome.metrics.observedAt)} UTC,
      inside {windowWords(period)}.
    </Text>
    <FitTable
      caption={`Telemetry for ${queue}, ${taskType}`}
      columns={[
        { key: 'measure', label: 'Measure', rowHeader: true },
        { key: 'value', label: 'Observed', custom: true },
        { key: 'limit', label: 'Host limit' },
        { key: 'verdict', label: 'Against the limit', custom: true },
      ]}
      rows={telemetryRows(outcome.metrics)}
    >
      {#snippet cell({ key, value })}
        {#if key === 'verdict'}
          {@const verdict = value as Verdict}
          <Badge size="sm" variant={verdict.tone}>{verdict.text}</Badge>
        {:else if String(value) === missing}
          <span class="muted">{missing}</span>
        {:else}{String(value)}{/if}
      {/snippet}
    </FitTable>
    <Text variant="caption" as="p">
      Limits are the host's own targets, not Temporal settings.
    </Text>
  </div>
{/if}

<style>
  .reported {
    display: grid;
    gap: var(--cinder-space-4);
  }
  .muted {
    color: var(--cinder-text-muted);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

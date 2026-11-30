<script lang="ts">
  // `task-queue.telemetry`: what a metrics source the host installs says about one exact queue and
  // task type, over a window that ends now and is never longer than 60 seconds. It is a read the
  // person asks for. A host that installs no source gets one sentence saying so, and no control.
  import { Button, InlineLoading, Select, Text } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import { TemporalOperationError } from 'temporal-web';
  import { getTemporalUiHost } from '../../../host/context.js';
  import type { QueueTaskType } from '../lib/queue-facts.js';
  import {
    outcomeOf,
    telemetryWindow,
    windowOptions,
    type TelemetryOutcome,
  } from '../lib/telemetry.js';
  import { readTelemetry } from '../operations.js';
  import TelemetryResult from './telemetry-result.svelte';

  let {
    taskQueue,
    pageTaskType,
    installed,
  }: {
    taskQueue: string;
    /** The task type the page is about; the read starts with it. */
    pageTaskType: QueueTaskType;
    /** False when the host installs no metrics source. */
    installed: boolean;
  } = $props();

  const transport = getTemporalTransport();
  const host = getTemporalUiHost();

  // The read starts with the page's own task type, and the person may ask about another.
  let chosenType = $state<QueueTaskType | undefined>();
  const taskType = $derived(chosenType ?? pageTaskType);
  let chosenWindow = $state('30');
  let stage = $state<'idle' | 'reading' | 'done'>('idle');
  let outcome = $state.raw<TelemetryOutcome | undefined>();
  let asked = $state.raw<{ from: number; to: number } | undefined>();
  let controller: AbortController | undefined;
  $effect(() => () => controller?.abort());
  // Reading again is needed when the question changes.
  $effect(() => {
    void taskType;
    void chosenWindow;
    untrack(() => {
      controller?.abort();
      stage = 'idle';
    });
  });

  async function read() {
    controller?.abort();
    const mine = new AbortController();
    controller = mine;
    const span = telemetryWindow(Date.now(), Number(chosenWindow));
    asked = span;
    stage = 'reading';
    try {
      const observation = await transport().execute(
        readTelemetry,
        {
          queue: {
            kind: 'task-queue',
            connectionId: host().scope.connectionId,
            namespace: host().scope.namespace ?? '',
            taskQueue,
            taskType,
          },
          from: span.from,
          to: span.to,
        },
        { signal: mine.signal },
      );
      if (mine.signal.aborted) return;
      outcome = outcomeOf(observation);
    } catch (cause) {
      if (mine.signal.aborted) return;
      if (!(cause instanceof TemporalOperationError)) throw cause;
      const code = cause.detail.code;
      // A refusal is the same answer whether the gateway sends it as a failure or as an observation.
      outcome =
        code === 'FORBIDDEN' || code === 'UNAUTHENTICATED'
          ? { kind: 'unavailable', code }
          : { kind: 'failed', error: cause.detail };
    }
    stage = 'done';
  }
</script>

<div class="block" data-queue-telemetry>
  {#if !installed}
    <TelemetryResult
      outcome={undefined}
      queue={taskQueue}
      {taskType}
      period={{ from: 0, to: 0 }}
    />
  {:else}
    <div class="ask">
      <div class="fields">
        <div class="pick">
          <Select
            id="telemetry-task-type"
            label="Task type"
            size="sm"
            value={taskType}
            onValueChange={(next) => (chosenType = next as QueueTaskType)}
            options={[
              { value: 'workflow', label: 'Workflow' },
              { value: 'activity', label: 'Activity' },
              { value: 'nexus', label: 'Nexus' },
            ]}
          />
        </div>
        <div class="pick">
          <Select
            id="telemetry-window"
            label="Window, ending now"
            size="sm"
            bind:value={chosenWindow}
            options={[...windowOptions] as { value: string; label: string }[]}
          />
        </div>
      </div>
      <div class="action">
        <Button
          variant="secondary"
          size="md"
          label="Read telemetry"
          onclick={() => void read()}
        />
      </div>
    </div>
    {#if stage === 'reading'}
      <InlineLoading status="active" description="Asking the metrics source" />
    {:else if stage === 'done' && asked !== undefined}
      <TelemetryResult {outcome} queue={taskQueue} {taskType} period={asked} />
    {:else}
      <Text variant="caption" as="p">
        A read. The window is at most 60 seconds.
      </Text>
    {/if}
  {/if}
</div>

<style>
  .block {
    display: grid;
    gap: var(--cinder-space-4);
  }
  /* Each select is 16rem wide where two share a row and takes the row where each has one to itself,
     as the diagnosis's task type control does on a phone, up to 24rem. */
  .pick {
    flex: 1 1 16rem;
    min-inline-size: 0;
    max-inline-size: min(24rem, 100%);
  }
  /* The fields share a row, and the action sits on its own row under them: a button level with the
     bottom of two labelled fields would be an action row of mixed heights. */
  .ask {
    display: grid;
    gap: var(--cinder-space-4);
  }
  .action {
    justify-self: start;
  }
  .fields {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-4);
    align-items: start;
    min-inline-size: 0;
    max-inline-size: 100%;
  }
</style>

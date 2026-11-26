<script lang="ts">
  // One run of the chain as the rail draws it: its status, the build it ran on, its event count,
  // and the sentence that says how far the trace read it.
  import { Badge, Text } from '@lostgradient/cinder';
  import StatusBadge from '../../../components/status-badge.svelte';
  import { statusWord, type ChainRun } from '../lib/chain-model.js';
  import { buildNote, historyNote } from '../lib/run-notes.js';

  let {
    run,
    current,
    traceRead,
    hideStatus = false,
  }: {
    run: ChainRun;
    current: boolean;
    /** False when the trace could not be read at all, so no run was reached by it. */
    traceRead: boolean;
    /** The rail already says every earlier run continued as new, so the badge is not repeated. */
    hideStatus?: boolean;
  } = $props();

  const history = $derived(historyNote(run, traceRead));
  const note = $derived(buildNote(run));
</script>

<div class="body" data-run-id={run.runId}>
  <div class="badges">
    {#if run.status !== undefined && !hideStatus}
      <StatusBadge word={statusWord(run.status)} />
    {/if}
    {#if current}<Badge size="sm" variant="accent">Current run</Badge>{/if}
    {#if run.build.kind === 'known'}
      <Badge size="sm" monospace>{run.build.label}</Badge>
    {/if}
    {#if run.events !== undefined}
      <Text variant="caption" as="span">
        {run.events}
        {run.events === 1 ? 'event' : 'events'}
      </Text>
    {/if}
  </div>
  {#if history !== undefined}
    <Text variant="caption" as="span">{history}</Text>
  {/if}
  {#if note !== undefined}
    <Text variant="caption" as="span">
      {note}
      {#if run.build.kind === 'unreadable'}
        <code class="error-code" data-error-code={run.build.code}>
          {run.build.code}
        </code>
      {/if}
    </Text>
  {/if}
</div>

<style>
  .body {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
  }
  .error-code {
    font-family: var(--cinder-font-mono);
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
  }
</style>

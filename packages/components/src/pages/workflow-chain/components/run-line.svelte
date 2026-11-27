<script lang="ts">
  // One run of the chain as the rail draws it: its status, the build it ran on, its event count,
  // and the sentence that says how far the trace read it. Which run is the current one is said once,
  // by the "Current run" row of the chain's facts, not again on its line. The line carries the link
  // to its run, because a Timeline entry is not a link.
  import { Badge, Button, Text } from '@lostgradient/cinder';
  import StatusBadge from '../../../components/status-badge.svelte';
  import { statusWord, type ChainRun } from '../lib/chain-model.js';
  import { buildNote } from '../lib/run-notes.js';

  let {
    run,
    href,
    label,
    hideStatus = false,
  }: {
    run: ChainRun;
    /** The run's own page; the line has no link when the host has no address for it. */
    href: string | undefined;
    /** The link's accessible name, which carries the visible words. */
    label: string;
    /** The rail already says every earlier run continued as new, so the badge is not repeated. */
    hideStatus?: boolean;
  } = $props();

  const note = $derived(buildNote(run));
</script>

<div class="body" data-run-id={run.runId}>
  <div class="badges">
    {#if run.status !== undefined && !hideStatus}
      <StatusBadge word={statusWord(run.status)} />
    {/if}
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
  {#if href !== undefined}
    <div class="open">
      <Button {href} variant="ghost" size="sm" flush aria-label={label}>
        Open run
      </Button>
    </div>
  {/if}
</div>

<style>
  .body {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .open {
    justify-self: start;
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

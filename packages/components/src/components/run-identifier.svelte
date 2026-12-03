<script lang="ts">
  // A run id the way every page names one: an ellipsis and the last six characters, in monospace,
  // with the whole id on hover and under a copy button. One formatter (`shortRun`) so the same run
  // reads the same on the run page, the chain, the Executions table and the project status.
  import { CopyButton } from '@lostgradient/cinder';
  import { shortRun } from '../lib/run/identifiers.js';

  let {
    runId,
    copyLabel = 'Copy the run ID',
    copiedLabel = 'Run ID copied',
  }: {
    runId: string;
    copyLabel?: string;
    copiedLabel?: string;
  } = $props();
</script>

<span class="identifier">
  <code title={runId}>{shortRun(runId)}</code>
  <CopyButton value={runId} label={copyLabel} {copiedLabel} />
</span>

<style>
  .identifier {
    display: inline-flex;
    align-items: baseline;
    gap: var(--cinder-space-1);
    min-inline-size: 0;
    max-inline-size: 100%;
  }
  .identifier code {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-inline-size: 0;
    font-family: var(--cinder-font-mono);
  }
</style>

<script lang="ts">
  // A command whose outcome is not known is never retried: the answer was lost, so the page cannot
  // say whether it ran. The callout carries that meaning and points at the command journal, which
  // reconciles what the host recorded with what Temporal shows. One shape for every direct command.
  import { Callout, Link } from '@lostgradient/cinder';

  let {
    what,
    code,
    journalHref,
  }: {
    /** What was sent, as a noun phrase: `The pause`. */
    what: string;
    code: string;
    journalHref: string | undefined;
  } = $props();
</script>

<div data-unknown-outcome>
  <Callout variant="warning" title={`${what} may or may not have happened`}>
    Do not send it again. Check the command journal and what Temporal shows
    first.
    <code class="error-code" data-error-code={code}>{code}</code>
    {#snippet action()}
      {#if journalHref}<Link variant="more" href={journalHref}>
          Open the command journal
        </Link>{/if}
    {/snippet}
  </Callout>
</div>

<style>
  .error-code {
    font-family: var(--cinder-font-mono);
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
    overflow-wrap: anywhere;
  }
</style>

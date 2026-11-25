<script lang="ts">
  // An error reads as a plain sentence first, with the raw code after it as a small monospace
  // suffix: "Temporal is down. UNAVAILABLE". The code never leads a sentence, and it stays in the
  // page for anyone who needs to quote it.
  import type { Snippet } from 'svelte';

  let {
    message,
    code,
    children,
  }: {
    message: string;
    code: string;
    /** More sentences that belong before the code, such as what to do next. */
    children?: Snippet;
  } = $props();

  const sentence = $derived.by(() => {
    const trimmed = message.trim();
    return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
  });
</script>

<span class="sentence">{sentence}</span>
{#if children}<span class="more">{@render children()}</span>{/if}
<code class="error-code" data-error-code={code}>{code}</code>

<style>
  .error-code {
    font-family: var(--cinder-font-mono);
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
    overflow-wrap: anywhere;
  }
</style>

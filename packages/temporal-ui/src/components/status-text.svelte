<script lang="ts">
  // Prose that mentions a status. Write the status as [[Running]] in the text and it renders as the
  // same inline badge the tables use, so "the run may already be [[Terminated]]" shows a badge
  // mid-sentence.
  import StatusBadge from './status-badge.svelte';

  let { text }: { text: string } = $props();
  const parts = $derived(text.split(/\[\[(.+?)\]\]/));
</script>

{#each parts as part, index (index)}{#if index % 2}<StatusBadge
      word={part}
    />{:else}{part}{/if}{/each}

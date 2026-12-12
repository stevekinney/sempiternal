<script lang="ts">
  // Product copy marks identifiers (commands, package names, versions) with backticks, as the
  // repository's documents do. They render in the monospace face, as every identifier in the UI is.
  let { text }: { text: string } = $props();

  const segments = $derived(
    text.split('`').map((value, index) => ({ value, code: index % 2 === 1 })),
  );
</script>

<!-- prettier-ignore -->
{#each segments as segment, index (index)}{#if segment.code}<code>{segment.value}</code>{:else}{segment.value}{/if}{/each}

<style>
  code {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
</style>

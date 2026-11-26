<script lang="ts">
  // Prototype furniture, kept out of the design: the controls that stand in for what a real host or
  // server decides (which run is open, what a connection reports). A page wraps them in this and
  // they are drawn in the design notes strip below the page (see app.svelte), never in the page
  // itself, so a builder cannot mistake one for a product control. Every state they choose can also
  // be named in the page's address, so a link opens the page in that state.
  import type { Snippet } from 'svelte';

  let { children }: { children: Snippet } = $props();
  let element = $state<HTMLElement | null>(null);

  // The strip is outside the page's own markup; the controls keep their bindings when they move.
  $effect(() => {
    const target = document.getElementById('example-controls');
    if (!target || !element) return;
    target.appendChild(element);
    return () => element?.remove();
  });
</script>

<div bind:this={element} class="examples">{@render children()}</div>

<style>
  .examples { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3) var(--cinder-space-5); align-items: end; }
  .examples > :global(*) { max-inline-size: 24rem; }
</style>

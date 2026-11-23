<script lang="ts" module>
  /** One piece of a sentence: plain text, or a status word that renders as the inline badge. */
  export type StatusTextSegment = string | { status: string };
</script>

<script lang="ts">
  // Prose that mentions a status. Pass the sentence as segments, with each status word as
  // `{ status: 'Terminated' }`, and it renders as the same inline badge the tables use, so a
  // sentence such as "the run may already be" followed by that segment shows a badge mid-sentence.
  // Segments are structured, so no marker syntax has to be parsed out of text and a status word that
  // arrives from a server can never be mistaken for markup.
  import StatusBadge from './status-badge.svelte';

  let { segments }: { segments: StatusTextSegment[] } = $props();
</script>

{#each segments as segment, index (index)}{#if typeof segment === 'string'}{segment}{:else}<StatusBadge
      word={segment.status}
    />{/if}{/each}

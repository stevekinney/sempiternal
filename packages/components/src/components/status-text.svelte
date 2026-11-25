<script lang="ts" module>
  /**
   * One piece of a sentence: plain text, a status word that renders as the inline badge, or an
   * identifier (a queue, a schedule, a batch) that renders in monospace.
   */
  export type StatusTextSegment =
    string | { status: string } | { code: string };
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

{#each segments as segment, index (index)}{#if typeof segment === 'string'}{segment}{:else if 'code' in segment}<code
      class="identifier"
    >
      {segment.code}
    </code>{:else}<StatusBadge word={segment.status} />{/if}{/each}

<style>
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
  }
</style>

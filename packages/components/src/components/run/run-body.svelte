<script lang="ts">
  // What sits under a run's tabs: the page's content and, from 1100px up, its rail, both starting on
  // the first row together. Below 1100px the rail is not drawn and the page moves its facts into
  // the content (a "Run details" disclosure), so a narrow screen reads the story first.
  import type { Snippet } from 'svelte';
  import '../../page-layout.css';

  let { rail, children }: { rail?: Snippet; children: Snippet } = $props();
</script>

<div class="body" class:with-rail={rail} data-run-body>
  <div class="content page-layout">{@render children()}</div>
  {#if rail}<aside class="rail page-layout" aria-label="Run details">
      {@render rail()}
    </aside>{/if}
</div>

<style>
  .body {
    display: grid;
    gap: var(--cinder-space-8);
    min-inline-size: 0;
    align-items: start;
  }
  .body.with-rail {
    grid-template-columns: minmax(0, 1fr) minmax(0, 15rem);
    gap: var(--cinder-space-7);
  }
  /* The content column and the rail keep the kit's `page-layout` rhythm: a section sits one section
     step under what is above it, and nothing adds to that step. */
  .content,
  .rail {
    min-inline-size: 0;
  }
  /* A rail group's heading must read as higher than its rows' labels, which are bold too. */
  .rail :global(.cinder-section__title) {
    font-size: var(--cinder-text-lg);
  }
  @media (max-width: 1100px) {
    .body.with-rail {
      grid-template-columns: minmax(0, 1fr);
    }
    .rail {
      display: none;
    }
  }
</style>

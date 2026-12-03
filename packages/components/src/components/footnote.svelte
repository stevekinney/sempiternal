<script lang="ts">
  // A caption or footnote after a table, list or card. Every one sits the same step under what it
  // follows and holds the measure of running text, so the gap does not depend on the page.
  import { Text } from '@lostgradient/cinder';
  import type { Snippet } from 'svelte';

  let {
    children,
    as = 'p',
  }: {
    children: Snippet;
    /** `div` when the footnote holds block content, such as the placeholder that reserves its line. */
    as?: 'p' | 'div';
  } = $props();
</script>

<div class="footnote" data-footnote>
  <Text variant="caption" {as}>{@render children()}</Text>
</div>

<style>
  .footnote {
    margin-block-start: var(--cinder-space-3);
    /* The muted step a section's description uses, so every caption on a page reads alike. */
    color: var(--cinder-text-muted);
    max-inline-size: 90ch;
  }
</style>

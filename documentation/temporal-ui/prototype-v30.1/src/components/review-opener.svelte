<script lang="ts">
  // The button that opens a review. While that review is open the action is not offered again as if it
  // were closed: the same place says it is under review, as the current item.
  import { Button } from '@lostgradient/cinder';

  let { label, ariaLabel, active = false, activeLabel = 'Under review', disabled = false, variant = 'secondary', size = 'sm', onclick }: { variant?: 'primary' | 'secondary' | 'danger' | 'ghost'; size?: 'sm' | 'md'; label: string; ariaLabel?: string; active?: boolean; activeLabel?: string; disabled?: boolean; onclick: () => void } = $props();
</script>

{#if active}
  <!-- A pressed button in the opener's own place and size, so the row keeps its baseline and spacing. It does nothing: the review is already open. -->
  <span class="current"><Button variant={variant === 'ghost' ? 'ghost' : 'secondary'} {size} label={activeLabel} aria-pressed="true" aria-current="true" onclick={() => {}} /></span>
{:else}
  <Button {variant} {size} {label} aria-label={ariaLabel} {disabled} {onclick} />
{/if}

<style>
  .current { display: inline-flex; }
  .current :global(.cinder-button) { min-inline-size: max-content; background: var(--cinder-selected-background); border-color: transparent; color: var(--cinder-text-default); opacity: 1; cursor: default; }
  .current :global(.cinder-button__label) { white-space: nowrap; }
</style>

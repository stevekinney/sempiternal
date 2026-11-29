<script lang="ts">
  // The button that opens a review. While that review is open the action is not offered again as
  // if it were closed: the same place says it is under review, as a pressed button that is the
  // current item. Every destructive review uses this one opener, so no page words it by hand.
  import { Button } from '@lostgradient/cinder';

  let {
    label,
    ariaLabel,
    active = false,
    activeLabel = 'Under review',
    disabled = false,
    variant = 'secondary',
    size = 'sm',
    onclick,
  }: {
    /** The opener's words while its review is closed, such as `Review delete`. */
    label: string;
    /** The full accessible name, such as `Review delete of orders`, when the label is short. */
    ariaLabel?: string;
    /** True while the review this opener opens is open. */
    active?: boolean;
    /** What the opener says while its review is open, such as `Cancel under review`. */
    activeLabel?: string;
    disabled?: boolean;
    /** A destructive review opens with a solid danger face. */
    variant?: 'primary' | 'secondary' | 'danger';
    size?: 'sm' | 'md';
    onclick: () => void;
  } = $props();
</script>

{#if active}
  <!-- A pressed button in the opener's own place and size, so the row keeps its baseline and
       spacing. It does nothing: the review is already open. -->
  <span class="current">
    <Button
      variant="secondary"
      {size}
      label={activeLabel}
      aria-pressed="true"
      aria-current="true"
      onclick={() => {}}
    />
  </span>
{:else}
  <Button
    {variant}
    {size}
    {label}
    aria-label={ariaLabel}
    {disabled}
    {onclick}
  />
{/if}

<style>
  .current {
    display: inline-flex;
  }
  .current :global(.cinder-button) {
    min-inline-size: max-content;
    background: var(--cinder-selected-background);
    border-color: transparent;
    color: var(--cinder-text-default);
    opacity: 1;
    cursor: default;
  }
  .current :global(.cinder-button__label) {
    white-space: nowrap;
  }
</style>

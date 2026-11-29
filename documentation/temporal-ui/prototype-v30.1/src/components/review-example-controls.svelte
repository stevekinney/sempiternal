<script lang="ts">
  // Prototype furniture, kept out of the review itself: these stand in for what a real host and server
  // decide. They sit in the design notes, below the page, while a review is open.
  import { Select, Text, Toggle } from '@lostgradient/cinder';
  import { hostPolicy, reviewExample } from './plan-review.svelte';

  const options = $derived([
    { value: 'applies', label: 'Applies cleanly' },
    { value: 'changed', label: 'State changed before apply' },
    { value: 'expired', label: 'Plan expired' },
    ...reviewExample.extra,
  ]);
</script>

<section class="controls" aria-label="Plan review examples">
  <Text variant="caption" as="p">Design notes: these controls exist only in this prototype. They stand in for what a real host and server decide.</Text>
  <Select id="plan-outcome" bind:value={reviewExample.outcome} label="If the plan is applied, the example" {options} />
  <Toggle id="plan-only-policy" label="This host makes planned commands plan-only" bind:checked={hostPolicy.planOnly} />
</section>

<style>
  .controls { display: grid; gap: var(--cinder-space-3); justify-items: start; }
</style>

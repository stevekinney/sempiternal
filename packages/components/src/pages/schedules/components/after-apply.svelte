<script lang="ts">
  // What the page shows once a reviewed plan has applied: the schedule is read again and the page
  // says what Temporal shows now, because what Temporal shows now does not prove that this request
  // caused it.
  import { Text } from '@lostgradient/cinder';
  import { untrack } from 'svelte';

  let {
    onapplied,
    report,
  }: {
    /** Reads the schedule again, once, when this appears. */
    onapplied: () => Promise<void>;
    /** What the schedule reads now, in one sentence, or `undefined` while it is not known. */
    report: () => string | undefined;
  } = $props();
  let reading = $state.raw<Promise<void> | undefined>();
  $effect(() => {
    reading = untrack(() => onapplied());
  });
</script>

{#if reading !== undefined}
  {#await reading}
    <Text variant="caption" as="p" role="status">
      Reading the schedule again.
    </Text>
  {:then}
    <Text variant="caption" as="p" role="status" data-after-apply="read">
      {report() ?? 'Temporal shows the schedule as it was read just now.'}
    </Text>
  {:catch}
    <Text variant="caption" as="p" role="status" data-after-apply="failed">
      The schedule could not be read again, so this page cannot say what
      Temporal shows now.
    </Text>
  {/await}
{/if}

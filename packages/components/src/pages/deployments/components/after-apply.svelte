<script lang="ts">
  // What the page shows once a reviewed delete has applied: the deployment is read again and the
  // page says whether Temporal still names the target, because what Temporal shows now does not
  // prove that this request caused it.
  import { Callout, Text } from '@lostgradient/cinder';
  import { untrack } from 'svelte';

  let {
    name,
    noun,
    stillThere,
    onapplied,
  }: {
    name: string;
    /** What was deleted: `deployment` or `build`. */
    noun: string;
    /** Whether the read after the apply still names the target; `undefined` until it is read. */
    stillThere: () => boolean | undefined;
    onapplied: () => Promise<void>;
  } = $props();
  // The deployment is read again once, when this appears, and never again by a re-render.
  let reading = $state.raw<Promise<void> | undefined>();
  $effect(() => {
    reading = untrack(() => onapplied());
  });
</script>

{#if reading !== undefined}
  {#await reading}
    <Text variant="caption" as="p" role="status">
      Reading the deployment again.
    </Text>
  {:then}
    <div
      class="applied"
      role="status"
      data-after-apply={stillThere() === true ? 'present' : 'gone'}
    >
      {#if stillThere() === true}
        <Callout
          variant="warning"
          title="Temporal still shows the {noun} {name}"
        >
          The delete may not have taken effect yet, or something added it again.
        </Callout>
      {:else}
        <Callout
          variant="success"
          title="The {noun} {name} is no longer listed"
        >
          Temporal was read again after the apply and no longer names it.
        </Callout>
      {/if}
    </div>
  {:catch}
    <div class="applied">
      <Callout variant="warning" title="The deployment could not be read again">
        This page cannot say whether Temporal still lists the {noun}
        {name}.
      </Callout>
    </div>
  {/await}
{/if}

<style>
  /* The review lays what follows an apply in a wrapping row, so the result takes a row of its own. */
  .applied {
    flex: 1 1 100%;
    min-inline-size: 0;
  }
</style>

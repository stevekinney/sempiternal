<script lang="ts">
  // What the list shows once a reviewed plan has applied: the list is read again and the page says
  // whether Temporal still names the target, because what Temporal shows now does not prove that
  // this request caused it.
  import { Callout, Text } from '@lostgradient/cinder';
  import { untrack } from 'svelte';

  let {
    name,
    stillListed,
    onapplied,
  }: {
    name: string;
    stillListed: () => boolean | undefined;
    onapplied: () => Promise<void>;
  } = $props();
  // The list is read again once, when this appears, and never again by a re-render.
  let reading = $state.raw<Promise<void> | undefined>();
  $effect(() => {
    reading = untrack(() => onapplied());
  });
</script>

{#if reading !== undefined}
  {#await reading}
    <Text variant="caption" as="p" role="status">
      Reading the endpoint list again.
    </Text>
  {:then}
    <div
      class="applied"
      role="status"
      data-after-apply={stillListed() === true ? 'listed' : 'gone'}
    >
      {#if stillListed() === true}
        <Callout variant="warning" title="Temporal's list still shows {name}">
          The delete may not have taken effect yet, or something created it
          again.
        </Callout>
      {:else}
        <Callout variant="success" title="{name} is no longer listed">
          Temporal's list was read again after the apply and no longer names it.
        </Callout>
      {/if}
    </div>
  {:catch}
    <div class="applied">
      <Callout
        variant="warning"
        title="The endpoint list could not be read again"
      >
        This page cannot say whether Temporal still lists {name}.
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

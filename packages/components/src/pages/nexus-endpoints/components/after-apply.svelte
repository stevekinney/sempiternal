<script lang="ts">
  // What the list shows once a reviewed plan has applied: the list is read again and the page says
  // whether Temporal still names the target, because what Temporal shows now does not prove that
  // this request caused it.
  import { Text } from '@lostgradient/cinder';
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
    <Text
      variant="caption"
      as="p"
      role="status"
      data-after-apply={stillListed() === true ? 'listed' : 'gone'}
    >
      {#if stillListed() === true}
        Temporal's list still shows {name}. The delete may not have taken effect
        yet, or something created it again.
      {:else}
        Temporal's list no longer shows {name}.
      {/if}
    </Text>
  {:catch}
    <Text variant="caption" as="p" role="status">
      The endpoint list could not be read again, so this page cannot say whether
      Temporal still lists {name}.
    </Text>
  {/await}
{/if}

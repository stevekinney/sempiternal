<script lang="ts">
  import { page } from '$app/state';
  import { onDestroy, untrack } from 'svelte';
  import { createPayloadResource } from 'temporal-svelte';
  import { createHttpCodec } from 'temporal-integration/codecs';
  import PayloadConsumer, {
    setPayloadResource,
  } from './payload-consumer.svelte';
  import type { PageProps } from './$types';

  let { data }: PageProps = $props();
  let firstVisible = $state(true);
  let useReplacementCodec = $state(false);
  const codec = $derived(
    createHttpCodec({
      endpoint: new URL(
        useReplacementCodec ? '/replacement-codec' : '/fixture-codec',
        page.url.origin,
      ),
      provenance: {
        ...data.provenance,
        configurationId: useReplacementCodec
          ? 'replacement-codec'
          : data.provenance.configurationId,
      },
      headers: () => ({ 'x-fixture-codec': 'browser-decoder' }),
    }),
  );
  const resource = setPayloadResource(
    createPayloadResource({
      scope: () => data.scope,
      readPayload: () => data.source,
      decoder: () => codec,
      initial: untrack(() => data.snapshot),
    }),
  );
  onDestroy(resource.dispose);
</script>

<main>
  <h1>Payload fixture</h1>
  <button onclick={() => (firstVisible = false)}>Remove first consumer</button>
  <button onclick={() => (useReplacementCodec = true)}>Replace codec</button>
  {#if firstVisible}
    <PayloadConsumer name="First" original={data.source.payload.data} />
  {/if}
  <PayloadConsumer name="Second" original={data.source.payload.data} />
</main>

<script module lang="ts">
  import { createContext } from 'svelte';
  import type { createPayloadResource } from 'temporal-svelte';

  export const [getPayloadResource, setPayloadResource] =
    createContext<ReturnType<typeof createPayloadResource>>();
</script>

<script lang="ts">
  import { activateResource } from 'temporal-svelte/attachments';

  let { name, original }: { name: string; original?: string } = $props();
  const resource = getPayloadResource();
  const interpretation = $derived(resource.result?.data.interpretation);
</script>

<section aria-label={`${name} consumer`} {@attach activateResource(resource)}>
  <output aria-label={`${name} original payload`}>{original}</output>
  <output aria-label={`${name} decoded payload`}>
    {interpretation?.state === 'interpreted'
      ? interpretation.value
      : (interpretation?.state ?? 'unavailable')}
  </output>
  {#if resource.initialError || resource.refreshError}
    <p role="alert">{(resource.initialError ?? resource.refreshError)?.code}</p>
  {/if}
</section>

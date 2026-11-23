<script lang="ts">
  import { page } from '$app/state';
  import { nexusEndpointsPage as NexusEndpointsPage } from '@temporal-toolkit/components';

  // The router already decoded the segment, so the kit page receives the exact identifier.
  const endpointId = $derived(page.params.endpointId);
</script>

<svelte:head><title>Nexus endpoint | Temporal</title></svelte:head>

<NexusEndpointsPage {endpointId} />

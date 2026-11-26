<script lang="ts">
  import { page } from '$app/state';
  import { standaloneNexusPage as StandaloneNexus } from '@temporal-toolkit/components';

  // The router already decoded each segment, so the kit page receives the exact identifiers.
  const operationId = $derived(page.params.operationId ?? '');
  const runId = $derived(page.params.runId ?? '');
</script>

<svelte:head><title>Standalone Nexus operation | Temporal</title></svelte:head>

<StandaloneNexus {operationId} {runId} />

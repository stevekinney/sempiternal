<script lang="ts">
  import { page } from '$app/state';
  import { deploymentsPage as DeploymentsPage } from '@temporal-toolkit/components';

  // The router already decoded each segment, so the kit page receives the exact identifiers.
  const deploymentName = $derived(page.params.deploymentName ?? '');
  const buildId = $derived(page.params.buildId ?? '');
</script>

<svelte:head><title>Deployment | Temporal</title></svelte:head>

<DeploymentsPage {deploymentName} {buildId} />

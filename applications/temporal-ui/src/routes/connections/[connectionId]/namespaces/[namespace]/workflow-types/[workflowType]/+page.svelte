<script lang="ts">
  import { page } from '$app/state';
  import { domainViewPage as DomainViewPage } from '@temporal-toolkit/components';

  // The router already decoded the segment, so the kit page receives the exact workflow type.
  const workflowType = $derived(page.params.workflowType ?? '');
</script>

<svelte:head><title>{workflowType} | Temporal</title></svelte:head>

<DomainViewPage {workflowType} />

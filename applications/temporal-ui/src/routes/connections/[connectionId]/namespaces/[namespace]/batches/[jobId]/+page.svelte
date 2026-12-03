<script lang="ts">
  import { page } from '$app/state';
  import { batchesPage as BatchesPage } from '@temporal-toolkit/components';

  // The router already decoded the segment, so the kit page receives the exact identifier.
  const jobId = $derived(page.params.jobId);
</script>

<svelte:head><title>Batch | Temporal</title></svelte:head>

<BatchesPage {jobId} />

<script lang="ts">
  import { page } from '$app/state';
  import { workersPage as WorkersPage } from '@temporal-toolkit/components';

  // The router already decoded the segment, so the kit page receives the exact identifier.
  const workerInstanceKey = $derived(page.params.workerInstanceKey);
</script>

<svelte:head><title>Worker | Temporal</title></svelte:head>

<WorkersPage {workerInstanceKey} />

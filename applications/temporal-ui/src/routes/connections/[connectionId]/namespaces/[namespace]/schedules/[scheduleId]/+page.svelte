<script lang="ts">
  import { page } from '$app/state';
  import { schedulesPage as SchedulesPage } from '@temporal-toolkit/components';

  // The router already decoded the segment, so the kit page receives the exact identifier.
  const scheduleId = $derived(page.params.scheduleId);
</script>

<svelte:head><title>Schedule | Temporal</title></svelte:head>

<SchedulesPage {scheduleId} />

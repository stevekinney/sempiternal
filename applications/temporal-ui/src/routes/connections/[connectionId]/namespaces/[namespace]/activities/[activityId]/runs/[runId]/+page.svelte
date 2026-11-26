<script lang="ts">
  import { page } from '$app/state';
  import { standaloneActivityPage as StandaloneActivity } from '@temporal-toolkit/components';

  // The router already decoded each segment, so the kit page receives the exact identifiers.
  const activityId = $derived(page.params.activityId ?? '');
  const runId = $derived(page.params.runId ?? '');
</script>

<svelte:head><title>Standalone activity | Temporal</title></svelte:head>

<StandaloneActivity {activityId} {runId} />

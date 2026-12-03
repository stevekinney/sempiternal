<script lang="ts">
  import { page } from '$app/state';
  import { taskQueuePage as TaskQueuePage } from '@temporal-toolkit/components';

  // The router already decoded the segments, so the kit page receives the exact identifiers.
  const taskQueue = $derived(page.params.taskQueue ?? '');
  const taskType = $derived(page.params.taskType ?? '');
</script>

<svelte:head><title>Task queue | Temporal</title></svelte:head>

<TaskQueuePage {taskQueue} {taskType} />

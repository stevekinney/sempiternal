<script lang="ts">
  import { page } from '$app/state';
  import { workflowChainPage as WorkflowChain } from '@temporal-toolkit/components';

  // The router already decoded the segment, so the kit page receives the exact identifier.
  const workflowId = $derived(page.params.workflowId ?? '');
</script>

<svelte:head><title>Workflow chain | Temporal</title></svelte:head>

<WorkflowChain {workflowId} />

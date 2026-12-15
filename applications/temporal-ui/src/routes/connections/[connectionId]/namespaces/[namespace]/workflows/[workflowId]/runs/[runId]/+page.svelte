<script lang="ts">
  import { page } from '$app/state';
  import { runNowPage as RunNow } from '@temporal-toolkit/components';
  import RunArtifacts from '#lib/run-artifacts/run-artifacts.svelte';
</script>

<svelte:head><title>Run | Temporal</title></svelte:head>

<RunNow />
<!-- Keyed by connection, namespace, workflow and run, so another run's artifacts are never shown under this one's address. -->
{#key [page.params.connectionId, page.params.namespace, page.params.workflowId, page.params.runId].join('/')}
  <RunArtifacts
    run={{
      namespace: page.params.namespace ?? '',
      workflowId: page.params.workflowId ?? '',
      runId: page.params.runId ?? '',
    }}
  />
{/key}

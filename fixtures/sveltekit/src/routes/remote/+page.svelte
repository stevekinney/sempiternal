<script lang="ts">
  import { onDestroy } from 'svelte';
  import { createRemoteResource } from 'temporal-svelte/kit';
  import {
    workflowOperations,
    unwrapOperationEnvelope,
  } from 'temporal-web-core';
  import { searchWorkflows } from './search.remote.js';

  const remote = createRemoteResource({
    operationId: workflowOperations.search.descriptor.id,
    readInput: () => ({ namespace: 'fixture', query: 'remote' }),
    key: (criteria) => JSON.stringify(criteria),
    scopeKey: (criteria) => criteria.namespace,
    query: (criteria) => searchWorkflows({ criteria }),
  });
  onDestroy(remote.resource.dispose);
</script>

<main>
  <h1>Finite remote query fixture</h1>
  {#await remote.awaitable}
    <p>Loading workflows</p>
  {:then envelope}
    {@const snapshot = workflowOperations.search.output.parse(
      unwrapOperationEnvelope(envelope),
    )}
    <ul>
      {#each snapshot.entries as { execution } (execution.runId)}
        <li>{execution.workflowId}</li>
      {/each}
    </ul>
  {:catch}
    <p role="alert">Remote query failed</p>
  {/await}
  <button onclick={() => void remote.resource.refresh().catch(() => undefined)}>
    Refresh remote
  </button>
</main>

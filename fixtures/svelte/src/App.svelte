<script lang="ts">
  import { onDestroy } from 'svelte';
  import { createWorkflowSearchResource } from 'temporal-svelte';
  import { activateResource } from 'temporal-svelte/attachments';
  import { createFakeTransport } from 'temporal-gateway/testing';
  import type { VisibilityCriteria } from 'temporal-gateway';

  let criteria = $state.raw<VisibilityCriteria>({
    namespace: 'fixture',
    query: '',
  });
  let count = $state(0);
  let failure = $state(false);
  const transport = createFakeTransport(
    { connectionId: 'plain', authorizationKey: 'guest' },
    () => {
      count++;
      if (failure) throw new Error('Fixture refresh failure');
      return {
        entries: [
          {
            execution: {
              kind: 'workflow-execution',
              connectionId: 'plain',
              namespace: criteria.namespace,
              workflowId: criteria.query || 'seed',
              runId: '78caa35c-2265-4b78-bccf-b3bfaac620cc',
            },
            status: 'running',
            statusCode: 1,
            observation: {},
          },
        ],
      };
    },
  );
  const search = createWorkflowSearchResource({
    transport: () => transport,
    readCriteria: () => criteria,
    commitCriteria(next) {
      criteria = next;
    },
  });
  onDestroy(search.dispose);
</script>

<main {@attach activateResource(search)}>
  <h1>Workflow search fixture</h1>
  <form
    onsubmit={(event) => {
      event.preventDefault();
      void search.applyQuery().catch(() => undefined);
    }}
  >
    <label>
      Query <input bind:value={() => search.draftQuery, search.setDraftQuery} />
    </label>
    <button>Apply</button>
  </form>
  <button onclick={() => void search.refresh().catch(() => undefined)}>
    Refresh
  </button>
  <label><input type="checkbox" bind:checked={failure} /> Fail refresh</label>
  {#if search.initialError}<p role="alert">
      {search.initialError.message}
    </p>{/if}
  {#if search.refreshError}<p role="alert">
      {search.refreshError.message}
    </p>{/if}
  <ul>
    {#each search.result?.data.entries ?? [] as { execution } (execution.runId)}
      <li>{execution.workflowId}</li>
    {/each}
  </ul>
  <output aria-label="Read count">{count}</output>
</main>

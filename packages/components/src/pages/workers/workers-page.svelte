<script lang="ts">
  // The workers of a namespace and, when a link names one, that worker. The list and a worker are
  // two pages: a worker has its own address and a way back to the list. Neither changes a worker:
  // the design draws no control for its configuration.
  import WorkerDetail from './components/worker-detail.svelte';
  import WorkerList from './components/worker-list.svelte';

  // Absent, or empty, selects the list the design draws; a value opens that worker.
  let { workerInstanceKey }: { workerInstanceKey?: string } = $props();
  const selected = $derived(
    workerInstanceKey === undefined || workerInstanceKey === ''
      ? undefined
      : workerInstanceKey,
  );
</script>

{#if selected === undefined}
  <WorkerList />
{:else}
  {#key selected}<WorkerDetail workerInstanceKey={selected} />{/key}
{/if}

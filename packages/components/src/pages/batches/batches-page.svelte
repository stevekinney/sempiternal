<script lang="ts">
  // The batches of a namespace and, when a link names one, that job. The list and a job are two
  // pages: a job has its own address, read from `batch.describe`, and a breadcrumb back to the list.
  // A batch starts from a form at the top of the list and stops from the job's own page, each from a
  // reviewed plan.
  import BatchDetail from './components/batch-detail.svelte';
  import BatchList from './components/batch-list.svelte';

  // Absent, or empty, selects the list the design draws; a value opens that job.
  let { jobId }: { jobId?: string } = $props();
  const selected = $derived(
    jobId === undefined || jobId === '' ? undefined : jobId,
  );
</script>

{#if selected === undefined}
  <BatchList />
{:else}
  {#key selected}<BatchDetail jobId={selected} />{/key}
{/if}

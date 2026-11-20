<script lang="ts">
  import { page } from '$app/state';
  import { invalidate } from '$app/navigation';
  import { createLoaderResource } from 'temporal-svelte/kit';
  import type { PageProps } from './$types';

  let { data, form }: PageProps = $props();
  let draft = $derived(data.criteria.query);
  const search = createLoaderResource(
    () => data.snapshot,
    () => invalidate('temporal:search'),
  );
</script>

<main>
  <h1>Kit Visibility fixture</h1>
  <form method="GET" action={page.url.pathname}>
    <label>Query <input name="query" bind:value={draft} /></label>
    <button>Apply</button>
  </form>
  <button onclick={() => void search.refresh().catch(() => undefined)}>
    Refresh
  </button>
  <form method="POST" action="?/inspect">
    <input type="hidden" name="namespace" value="outside" />
    <input type="hidden" name="query" value="" />
    <button>Inspect another namespace</button>
  </form>
  {#if form && !form.ok}<p
      role="alert"
      data-failure={JSON.stringify(form.error)}
    >
      {form.error.code}: {form.error.message}
    </p>{/if}
  <ul>
    {#each search.result?.data.entries ?? [] as { execution } (execution.runId)}
      <li>{execution.workflowId}</li>
    {/each}
  </ul>
</main>

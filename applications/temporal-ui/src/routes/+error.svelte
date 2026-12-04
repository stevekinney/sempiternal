<script lang="ts">
  import { Link, PageHeader } from '@lostgradient/cinder';
  import { page } from '$app/state';

  const missing = $derived(page.status === 404);
  const title = $derived(
    missing ? 'Page not found' : 'This page could not load',
  );
</script>

<svelte:head>
  <title>{title} | Temporal</title>
</svelte:head>

<PageHeader
  {title}
  description={missing
    ? 'Check the address, or open Connections to choose a server and find the page again.'
    : 'Try refreshing the page, or open Connections to choose a server.'}
/>

{#if page.error?.message && page.error.message.toLowerCase() !== 'not found' && page.error.message !== 'Internal Error'}
  <p class="error-detail">{page.error.message}</p>
{/if}

<div>
  <Link href="/connections" underline="always" touchTarget>
    Back to Connections
  </Link>
</div>

<style>
  .error-detail {
    overflow-wrap: anywhere;
  }
</style>

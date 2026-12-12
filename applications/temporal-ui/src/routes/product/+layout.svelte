<script lang="ts">
  import type { Snippet } from 'svelte';
  import { page } from '$app/state';
  import ProductNavigation from '#lib/product/product-navigation.svelte';

  let { children }: { children: Snippet } = $props();
</script>

<ProductNavigation pathname={page.url.pathname} placement="header" />
{@render children()}

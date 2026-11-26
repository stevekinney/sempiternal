<script lang="ts">
  import UnbuiltRoute from '#lib/unbuilt-route.svelte';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
</script>

<UnbuiltRoute {data} />

<script lang="ts">
  // What a page that is part of the design and not built yet draws: the catch-all route and every
  // run tab that is still waiting for its page. It is a marker the browser tests read, and a plain
  // sentence for a person.
  import { EmptyState } from '@lostgradient/cinder';
  import type { UnbuiltRoute } from '#lib/unbuilt.js';

  let { data }: { data: UnbuiltRoute } = $props();

  // The registry labels a page "Run: history". The group before the colon reads like a prefix in a
  // sentence, so the page is named by what follows it: "History".
  const name = $derived.by(() => {
    const [, ...rest] = data.label.split(': ');
    const page = rest.length > 0 ? rest.join(': ') : data.label;
    return `${page.charAt(0).toUpperCase()}${page.slice(1)}`;
  });
</script>

<svelte:head>
  <title>{data.label} (not built yet) | Temporal</title>
</svelte:head>

<div
  data-route-status={data.status}
  data-route-id={data.routeId}
  data-route-parameters={JSON.stringify(data.parameters)}
>
  <EmptyState
    headingLevel={2}
    title="This page is not built yet"
    description={`${name} is part of the design and has a place in the navigation, but its page has not been built.`}
  />
</div>

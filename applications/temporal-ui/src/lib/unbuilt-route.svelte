<script lang="ts">
  // What a page that is part of the design and not built yet draws: the catch-all route and every
  // run tab that is still waiting for its page. It is a marker the browser tests read, and a plain
  // sentence for a person.
  import { EmptyState } from '@lostgradient/cinder';
  import type { UnbuiltRoute } from '#lib/unbuilt.js';

  let { data }: { data: UnbuiltRoute } = $props();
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
    description={`${data.label} is part of the design and has a place in the navigation, but its page has not been built.`}
  >
    <!-- The path breaks only at its slashes, so a narrow screen never splits a segment. -->
    <code>
      {#each data.pattern.split('/') as segment, index (index)}{#if index > 0}/<wbr
          />{/if}{segment}{/each}
    </code>
  </EmptyState>
</div>

<style>
  code {
    overflow-wrap: normal;
    word-break: normal;
  }
</style>

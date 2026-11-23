<script lang="ts">
  import { EmptyState } from '@lostgradient/cinder';
  import type { PageData } from './$types';

  let { data }: { data: PageData } = $props();
</script>

<div
  data-route-status={data.status}
  data-route-id={data.routeId}
  data-route-parameters={JSON.stringify(data.parameters)}
>
  <EmptyState
    title="This page is not built yet"
    description={`${data.label} is part of the design and has a place in the navigation, but its page has not been built.`}
  >
    <code>{data.pattern}</code>
  </EmptyState>
</div>

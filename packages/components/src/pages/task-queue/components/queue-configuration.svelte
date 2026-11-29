<script lang="ts">
  // The routing, limits and partitions of the queue, as one stack of facts. The page draws it twice:
  // in the rail beside the content from 1100px, and under a disclosure above that.
  import {
    DescriptionList,
    type DescriptionListItem,
  } from '@lostgradient/cinder';

  let { items }: { items: DescriptionListItem[] } = $props();
</script>

<DescriptionList stack {items} />

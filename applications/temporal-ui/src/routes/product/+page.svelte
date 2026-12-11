<script lang="ts">
  import { Link, PageHeader, Section } from '@lostgradient/cinder';
  import CapabilityList from '#lib/product/capability-list.svelte';
  import {
    audience,
    capabilities,
    productName,
    promise,
    repositoryLink,
  } from '#lib/product/content.js';

  const available = capabilities.filter(
    (capability) => capability.status === 'available',
  );
  const roadmap = capabilities.filter(
    (capability) => capability.status === 'roadmap',
  );
</script>

<svelte:head>
  <title>{productName} | Temporal</title>
</svelte:head>

<PageHeader headingLevel={1} title={productName} description={promise} />

<p class="audience">{audience}</p>
<p class="audience">
  <Link href={repositoryLink('documentation/compatibility.md')} external>
    See the tested configuration
  </Link>
</p>

<Section
  title="Available now"
  level={2}
  description="Each capability links the documents that show it works."
>
  <CapabilityList capabilities={available} />
</Section>

<Section
  title="On the roadmap"
  level={2}
  description="Proposed capabilities for a hosted service. None is available, and none has a date or a price."
>
  <CapabilityList capabilities={roadmap} />
</Section>

<style>
  .audience {
    margin: 0;
    max-inline-size: 70ch;
  }
</style>

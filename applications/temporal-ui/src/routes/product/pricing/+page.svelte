<script lang="ts">
  import { Link, PageHeader, Section } from '@lostgradient/cinder';
  import { pricing, repositoryLink } from '#lib/product/content.js';
</script>

<svelte:head>
  <title>Pricing | Temporal</title>
</svelte:head>

<PageHeader headingLevel={1} title="Pricing" description={pricing.summary} />

<Section title={pricing.heading} level={2}>
  <p data-pricing="paid-offer">{pricing.paidOffer}</p>
  <p>
    <Link href={repositoryLink('LICENSE')} external>Read the MIT license</Link>
  </p>
</Section>

<Section title="Roadmap" level={2}>
  <p data-pricing="roadmap">
    {pricing.roadmapNote}
    <a href="/product">See the roadmap</a>.
  </p>
</Section>

<style>
  p {
    margin: 0 0 var(--cinder-space-3);
    max-inline-size: 70ch;
  }
</style>

<script lang="ts">
  import { CodeBlock, Link, PageHeader } from '@lostgradient/cinder';
  import RichText from '#lib/product/rich-text.svelte';
  import { installSteps, repositoryLink } from '#lib/product/content.js';
</script>

<svelte:head>
  <title>Get started | Temporal</title>
</svelte:head>

<PageHeader
  headingLevel={1}
  title="Get started"
  description="Install the open-source tools and run them against a local Temporal Server. No account or signup is needed."
/>

<ol class="steps">
  {#each installSteps as step, index (index)}
    <li>
      <h2>{step.title}</h2>
      <p><RichText text={step.body} /></p>
      {#if step.command !== undefined}
        <CodeBlock code={step.command} language="shell" wrap />
      {/if}
      {#if index === installSteps.length - 1}
        <p>
          <Link
            href={repositoryLink('documentation/native-quickstart.md')}
            external
          >
            Open the native quickstart
          </Link>
        </p>
      {/if}
    </li>
  {/each}
</ol>

<style>
  .steps {
    display: grid;
    gap: var(--cinder-space-6);
    margin: 0;
    padding-inline-start: var(--cinder-space-5);
  }
  h2 {
    margin: 0;
    font-size: var(--cinder-text-lg);
    font-weight: 600;
  }
  p {
    margin: var(--cinder-space-2) 0;
    max-inline-size: 70ch;
  }
</style>

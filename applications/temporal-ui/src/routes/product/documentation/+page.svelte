<script lang="ts">
  import { Link, PageHeader, Section } from '@lostgradient/cinder';
  import { documentation, repositoryLink } from '#lib/product/content.js';
</script>

<svelte:head>
  <title>Documentation | Temporal</title>
</svelte:head>

<PageHeader
  headingLevel={1}
  title="Documentation"
  description="The guides and references in the Sempiternal repository."
/>

{#each documentation as group (group.title)}
  <Section title={group.title} level={2}>
    <dl>
      {#each group.links as link (link.label)}
        <div>
          <dt>
            <Link href={repositoryLink(link.path, link.anchor)} external>
              {link.label}
            </Link>
          </dt>
          <dd>{link.description}</dd>
        </div>
      {/each}
    </dl>
  </Section>
{/each}

<style>
  dl {
    display: grid;
    gap: var(--cinder-space-4);
    margin: 0;
  }
  dt {
    font-weight: 600;
  }
  dd {
    margin: var(--cinder-space-1) 0 0;
    color: var(--cinder-text-muted);
    max-inline-size: 70ch;
  }
</style>

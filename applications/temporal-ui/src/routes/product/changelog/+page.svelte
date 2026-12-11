<script lang="ts">
  import { Badge, Link, PageHeader, Section } from '@lostgradient/cinder';
  import RichText from '#lib/product/rich-text.svelte';
  import { changelog, repositoryLink } from '#lib/product/content.js';
</script>

<svelte:head>
  <title>Changelog | Temporal</title>
</svelte:head>

<PageHeader
  headingLevel={1}
  title="Changelog"
  description="What each published release contains, newest first."
/>

{#each changelog as entry (entry.version)}
  <Section title={entry.version} level={2}>
    <p class="meta">
      Published <time datetime={entry.published}>{entry.published}</time>
      {#if entry.prerelease}<Badge size="sm" variant="warning">
          Prerelease
        </Badge>{/if}
    </p>
    <ul>
      {#each entry.changes as change, index (index)}
        <li><RichText text={change} /></li>
      {/each}
    </ul>
  </Section>
{/each}

<p>
  <Link href={repositoryLink('documentation/release-notes.md')} external>
    Read the full release notes
  </Link>
</p>

<style>
  .meta {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--cinder-space-2);
    margin: 0 0 var(--cinder-space-3);
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
  }
  ul {
    display: grid;
    gap: var(--cinder-space-2);
    margin: 0;
    max-inline-size: 70ch;
  }
  p {
    margin: 0;
  }
</style>

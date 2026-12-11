<script lang="ts">
  // A list of capabilities with the same status. An available capability links the documents that
  // show it works; a roadmap capability says it is not available, because nothing yet shows it does.
  import { Badge, Link } from '@lostgradient/cinder';
  import { repositoryLink, type Capability } from './content.js';
  import RichText from './rich-text.svelte';

  let { capabilities }: { capabilities: readonly Capability[] } = $props();
</script>

<ul class="capabilities">
  {#each capabilities as capability (capability.id)}
    <li data-capability={capability.id} data-status={capability.status}>
      <div class="title">
        <h3>{capability.title}</h3>
        {#if capability.status === 'available'}
          <Badge size="sm" variant="success">Available</Badge>
        {:else}
          <Badge size="sm" variant="neutral">Roadmap</Badge>
        {/if}
      </div>
      <p><RichText text={capability.summary} /></p>
      {#if capability.status === 'available'}
        <ul class="evidence" aria-label="Evidence">
          {#each capability.evidence as evidence, index (index)}
            <li>
              <Link
                href={repositoryLink(evidence.path, evidence.anchor)}
                external
              >
                {evidence.label}
              </Link>
            </li>
          {/each}
        </ul>
      {:else}
        <p class="evidence">Not available. No date is committed.</p>
      {/if}
    </li>
  {/each}
</ul>

<style>
  .capabilities {
    display: grid;
    gap: var(--cinder-space-5);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .title {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--cinder-space-2);
  }
  h3 {
    margin: 0;
    font-size: var(--cinder-text-base);
    font-weight: 600;
  }
  p {
    margin: var(--cinder-space-1) 0 0;
    max-inline-size: 70ch;
  }
  .evidence {
    font-size: var(--cinder-text-sm);
    color: var(--cinder-text-muted);
  }
  ul.evidence {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-1) var(--cinder-space-4);
    margin: var(--cinder-space-1) 0 0;
    padding: 0;
    list-style: none;
  }
</style>

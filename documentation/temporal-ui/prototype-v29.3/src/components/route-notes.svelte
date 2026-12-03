<script lang="ts">
  import { Badge, DescriptionList, Divider, Section, Text } from '@lostgradient/cinder';
  import type { RouteNotes } from '../routes';

  let { notes, example, menu = false, reachedFrom = '', level }: { notes: RouteNotes; example: string; menu?: boolean; reachedFrom?: string; level: string } = $props();

  const facts = $derived([
    { term: 'Question it answers', definition: notes.question },
    { term: 'Who comes here', definition: notes.audience },
    { term: 'Cinder archetype', definition: notes.archetype },
    { term: 'Focal element', definition: notes.focal },
    { term: 'In the navigation', definition: menu ? `Yes, in the ${level} pages` : 'No. It is a detail page and is not a row in the menu' },
    ...(reachedFrom ? [{ term: 'Reached from', definition: reachedFrom }] : []),
    { term: 'Leads to', definition: notes.leadsTo },
    { term: 'Example address', definition: example },
  ]);
  const groups = $derived([
    { label: 'Reads once', items: notes.reads },
    { label: 'Stays live with', items: notes.live },
    { label: 'Commands', items: notes.commands },
  ]);
</script>

<Divider />
<Section title="Design notes" level={2}>
  <div class="notes">
    <DescriptionList items={facts} variant="two-column" />
    <div class="operations">
      {#each groups as group (group.label)}
        <div class="group">
          <Text variant="caption" as="span">{group.label}</Text>
          {#if group.items.length}
            <div class="badges">
              {#each group.items as item (item)}
                {#if item.startsWith('(')}<Text>{item.slice(1, -1)}</Text>{:else}<Badge monospace size="sm">{item}</Badge>{/if}
              {/each}
            </div>
          {:else}
            <Text variant="caption" as="span">None</Text>
          {/if}
        </div>
      {/each}
    </div>
    <div class="group">
      <Text variant="caption" as="span">States to design beyond the happy path</Text>
      <ul>
        {#each notes.states as item (item)}<li>{item}</li>{/each}
      </ul>
    </div>
  </div>
</Section>

<style>
  .notes {
    display: grid;
    gap: var(--cinder-space-5);
  }
  .operations {
    display: grid;
    gap: var(--cinder-space-4);
  }
  .group {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
  }
  ul {
    margin: 0;
    padding-inline-start: 1.2em;
    display: grid;
    gap: var(--cinder-space-1);
    color: var(--cinder-text-default);
  }
</style>

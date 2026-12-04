<script lang="ts">
  // The navigation for the level the person is on, from `navigation-model.ts`. The side rail and the
  // phone drawer both draw it, so the two never differ.
  import { SideNavigation } from '@lostgradient/cinder';
  import type { NavigationModel } from './navigation-model.js';

  let { model }: { model: NavigationModel } = $props();
</script>

<SideNavigation ariaLabel="Pages">
  {#if model.up}
    <SideNavigation.Item href={model.up.href}>
      {#snippet icon()}
        <svg
          viewBox="0 0 24 24"
          width="16"
          height="16"
          fill="none"
          stroke="currentColor"
          stroke-width="2"
          stroke-linecap="round"
          stroke-linejoin="round"
          aria-hidden="true"
        >
          <path d="m15 18-6-6 6-6" />
        </svg>
      {/snippet}
      <span class="up" title="{model.up.label} {model.up.identifier}">
        {model.up.label} <code class="identifier">{model.up.identifier}</code>
      </span>
    </SideNavigation.Item>
  {/if}
  <SideNavigation.Group label={model.heading} collapsible={false}>
    {#each model.items as item (item.id)}
      <SideNavigation.Item
        href={item.href}
        active={item.active}
        current={item.active ? 'page' : undefined}
      >
        {item.label}
      </SideNavigation.Item>
    {/each}
  </SideNavigation.Group>
</SideNavigation>

<style>
  /* Cinder's label ellipsizes its text, but not a flex child; a block span that can shrink does. */
  .up {
    display: block;
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  /* A connection's name is an identifier, so it is set in monospace, as it is everywhere else. */
  .identifier {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
</style>

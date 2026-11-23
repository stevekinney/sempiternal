<script lang="ts">
  import { Collapsible, SideNavigation } from '@lostgradient/cinder';
  import { MediaQuery } from 'svelte/reactivity';
  import {
    collapsedNavigationLabel,
    type NavigationGroup,
  } from './navigation-model.js';

  let { groups }: { groups: NavigationGroup[] } = $props();

  function ignoreDisabledClick(): void {}

  // Phone width folds the navigation into one collapsible; the fallback is the desktop layout.
  const narrow = new MediaQuery('max-width: 899px', false);
</script>

{#snippet list()}
  <SideNavigation ariaLabel="Pages">
    {#each groups as group (group.name)}
      <SideNavigation.Group label={group.name} disabled={group.disabled}>
        {#each group.items as item (item.id)}
          {#if item.href === undefined}
            <!-- The page is listed, as the design lists every page, and says why it cannot open.
                 Cinder's button-form item requires a click handler even when disabled, and a
                 disabled item never calls it. -->
            <SideNavigation.Item
              disabled
              onclick={ignoreDisabledClick}
              label={item.label}
              emptyLabel={item.unavailableReason}
            >
              {item.label}
            </SideNavigation.Item>
          {:else}
            <SideNavigation.Item
              href={item.href}
              active={item.active}
              current={item.active ? 'page' : undefined}
            >
              {item.label}
            </SideNavigation.Item>
          {/if}
        {/each}
      </SideNavigation.Group>
    {/each}
  </SideNavigation>
{/snippet}

{#if narrow.current}
  <Collapsible trigger={collapsedNavigationLabel} variant="flat">
    {@render list()}
  </Collapsible>
{:else}
  {@render list()}
{/if}

<script lang="ts">
  import { Button, Drawer } from '@lostgradient/cinder';
  import type { Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { reviewPanel } from '@temporal-toolkit/components';
  import type { ConnectionProfile } from '#lib/server/profiles.js';
  import Navigation from './navigation.svelte';
  import { buildNavigation, phoneNavigationLabel } from './navigation-model.js';
  import ScopeSwitcher from './scope-switcher.svelte';
  import { scopeOf } from './scope.js';
  import { connectionTarget, namespaceTarget } from './switching.js';

  let {
    profiles,
    pathname,
    navigate,
    children,
  }: {
    profiles: ConnectionProfile[];
    /** The raw, percent-encoded pathname. */
    pathname: string;
    navigate: (href: string) => void;
    children: Snippet;
  } = $props();

  const scope = $derived(scopeOf(pathname));
  const model = $derived(buildNavigation(scope, profiles));
  const narrow = new MediaQuery('max-width: 899px', false);
  // Below 1500px a review beside the page leaves too little room for the page rail as well, so
  // while a review is open the pages move into the menu, the way they do on a phone.
  const medium = new MediaQuery('max-width: 1499px', false);
  const compact = new MediaQuery('max-width: 1279px', false);
  const reviewOpen = $derived(reviewPanel.open && !narrow.current);
  const railless = $derived(narrow.current || (reviewOpen && medium.current));

  let drawerOpen = $state(false);
  let menuAnchor = $state<HTMLElement | null>(null);

  // Opening a page closes the drawer, and so does widening the window past the phone layout.
  $effect(() => {
    void pathname;
    drawerOpen = false;
  });
  $effect(() => {
    if (!railless) drawerOpen = false;
  });

  // A page link closes the drawer so the page it opens is what the person sees.
  function closeOnPageChoice(event: MouseEvent): void {
    if ((event.target as Element).closest('a')) drawerOpen = false;
  }
</script>

<div
  class="shell"
  data-review={reviewOpen ? '' : undefined}
  style:--review-width={compact.current ? '384px' : '448px'}
>
  <header class="top" class:narrow={narrow.current}>
    <div class="brand">
      <svg class="mark" viewBox="0 0 24 24" aria-hidden="true">
        <circle
          cx="12"
          cy="12"
          r="9"
          fill="none"
          stroke="currentColor"
          stroke-width="2.5"
        />
        <circle cx="12" cy="12" r="3.5" fill="currentColor" />
      </svg>
      <span class="wordmark">Temporal</span>
    </div>
    <ScopeSwitcher
      {profiles}
      connectionId={scope.connectionId}
      namespace={scope.namespace}
      onChooseConnection={(id) => navigate(connectionTarget(id))}
      onChooseNamespace={(name) =>
        scope.connectionId !== undefined &&
        navigate(namespaceTarget(pathname, scope.connectionId, name))}
    />
    {#if railless}
      <span bind:this={menuAnchor} class="menu-anchor">
        <Button
          iconOnly
          variant="ghost"
          size="lg"
          label={phoneNavigationLabel}
          aria-haspopup="dialog"
          aria-expanded={drawerOpen}
          onclick={() => (drawerOpen = true)}
        >
          {#snippet leadingIcon()}
            <svg
              viewBox="0 0 24 24"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              aria-hidden="true"
            >
              <path d="M4 6h16M4 12h16M4 18h16" />
            </svg>
          {/snippet}
        </Button>
      </span>
    {/if}
  </header>

  <div class="body" class:narrow={railless}>
    {#if railless}
      <Drawer
        bind:open={drawerOpen}
        title={phoneNavigationLabel}
        placement="left"
        size="md"
        triggerRef={menuAnchor?.querySelector('button') ?? null}
        closeIconLabel="Close navigation"
      >
        <div
          class="drawer-body"
          role="presentation"
          onclick={closeOnPageChoice}
        >
          <Navigation {model} />
        </div>
      </Drawer>
    {:else}
      <div class="rail"><Navigation {model} /></div>
    {/if}
    <main id="main">{@render children()}</main>
  </div>
</div>

<style>
  .shell {
    max-inline-size: 1320px;
    margin-inline: auto;
    padding: var(--cinder-space-4) var(--cinder-space-4) var(--cinder-space-8);
    /* A column, not a grid, so the phone header can stay in view for the whole page. */
    display: flex;
    flex-direction: column;
    gap: var(--cinder-space-5);
  }
  /* A review open beside the list takes the viewport's right edge; the page leaves that room. */
  .shell[data-review] {
    padding-inline-end: max(
      var(--cinder-space-4),
      calc(
        var(--review-width) + var(--cinder-space-5) -
          (100vw - min(100vw, 1320px)) / 2
      )
    );
  }
  /* One row of app chrome. Every item centres on the row, so the brand, the scope control and the
     menu button share one centre line at every pointer. */
  .top {
    display: flex;
    align-items: center;
    gap: var(--cinder-space-4);
    min-block-size: calc(
      var(--cinder-control-height-lg) + var(--cinder-space-3) +
        var(--cinder-border-width)
    );
    padding-block-end: var(--cinder-space-3);
    border-block-end: var(--cinder-border-width) solid
      var(--cinder-border-muted);
  }
  .top.narrow {
    gap: var(--cinder-space-2);
    position: sticky;
    top: 0;
    z-index: 1;
    background: var(--cinder-surface-canvas);
    padding-block-start: var(--cinder-space-2);
    margin-block-start: calc(var(--cinder-space-2) * -1);
  }
  /* The menu button sits at the end of the row whenever the pages are in the menu, on a phone or
     while a review has taken the page rail's room. */
  .menu-anchor {
    margin-inline-start: auto;
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--cinder-space-2);
    color: var(--cinder-accent-text);
    flex: none;
  }
  .mark {
    inline-size: 24px;
    block-size: 24px;
    flex: none;
  }
  .wordmark {
    font-size: var(--cinder-text-xl);
    font-weight: 700;
    letter-spacing: -0.01em;
    line-height: 1;
    color: var(--cinder-text-default);
  }
  /* Below 480px the brand and the menu button leave too little room for both scope segments in
     full, so the wordmark steps aside and the mark alone stands for the brand. The word stays in
     the page for assistive technology. */
  @media (max-width: 479px) {
    .wordmark {
      position: absolute;
      inline-size: 1px;
      block-size: 1px;
      overflow: hidden;
      clip-path: inset(50%);
      white-space: nowrap;
    }
  }
  .body {
    display: grid;
    grid-template-columns: 250px minmax(0, 1fr);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  .body.narrow {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--cinder-space-4);
  }
  .rail {
    position: sticky;
    top: calc(env(safe-area-inset-top, 0px) + var(--cinder-space-4));
    max-block-size: calc(100vh - var(--cinder-space-8));
    overflow: auto;
  }
  .drawer-body {
    min-inline-size: 0;
  }
  main {
    min-inline-size: 0;
    display: grid;
    gap: var(--cinder-space-6);
    align-content: start;
  }
</style>

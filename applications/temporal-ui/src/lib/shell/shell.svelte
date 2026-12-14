<script lang="ts">
  import { Button, Drawer, Link } from '@lostgradient/cinder';
  import type { Snippet } from 'svelte';
  import { MediaQuery } from 'svelte/reactivity';
  import { reviewPanel } from '@temporal-toolkit/components';
  import '@temporal-toolkit/components/page-layout.css';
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
  // A connection id that no profile names is a page that is not found, not a connection: the
  // switcher reads 'Choose one' and starts no namespace read on it, as the navigation offers only
  // Connections there.
  const knownConnectionId = $derived(
    profiles.some((profile) => profile.id === scope.connectionId)
      ? scope.connectionId
      : undefined,
  );
  // The layout is decided by the stylesheet, never by these: the structure below is rendered once
  // and `@media` rules show the page rail, the menu button and the drawer's room, so the server's
  // first paint is right at every width. The two queries only close the drawer when the window
  // grows past the width where the pages stand in the menu. That is behaviour, and it is safe to
  // start false: a closed drawer stays closed.
  const narrow = new MediaQuery('max-width: 899px', false);
  const medium = new MediaQuery('max-width: 1499px', false);
  // Below 1500px a review beside the page leaves too little room for the page rail as well, so
  // while a review is open the pages move into the menu, the way they do on a phone.
  const railless = $derived(
    narrow.current || (reviewPanel.open && medium.current),
  );

  let drawerOpen = $state(false);
  let menuAnchor = $state<HTMLElement | null>(null);
  let header = $state<HTMLElement | null>(null);

  // The document reserves scroll padding for the sticky header, measured from its current height.
  $effect(() => {
    const element = header;
    if (element === null) return;
    const root = document.documentElement;
    const observer = new ResizeObserver(() => {
      const height =
        getComputedStyle(element).position === 'sticky'
          ? element.getBoundingClientRect().height
          : 0;
      root.style.setProperty('--shell-header-height', `${height}px`);
    });
    observer.observe(element);
    return () => {
      observer.disconnect();
      root.style.removeProperty('--shell-header-height');
    };
  });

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

<div class="shell" data-review={reviewPanel.open ? '' : undefined}>
  <header class="top" bind:this={header}>
    <a class="skip" href="#main">Skip to content</a>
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
      connectionId={knownConnectionId}
      namespace={scope.namespace}
      onChooseConnection={(id) => navigate(connectionTarget(id))}
      onChooseNamespace={(name) =>
        knownConnectionId !== undefined &&
        navigate(namespaceTarget(pathname, knownConnectionId, name))}
    />
    <span bind:this={menuAnchor} class="menu-anchor">
      <Button
        iconOnly
        variant="ghost"
        size="sm"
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
  </header>

  <div class="body">
    <Drawer
      bind:open={drawerOpen}
      title={phoneNavigationLabel}
      placement="left"
      size="md"
      triggerRef={menuAnchor?.querySelector('button') ?? null}
      closeIconLabel="Close navigation"
    >
      <div class="drawer-body" role="presentation" onclick={closeOnPageChoice}>
        <Navigation {model} />
      </div>
    </Drawer>
    <div class="rail"><Navigation {model} /></div>
    <main id="main" class="page-layout" tabindex="-1">
      {@render children()}
    </main>
  </div>
  <footer>
    <nav aria-label="Sempiternal documentation">
      <ul>
        <li>
          <Link
            href="https://github.com/stevekinney/sempiternal/blob/main/documentation/native-quickstart.md"
            underline="always"
            touchTarget
          >
            Quickstart
          </Link>
        </li>
        <li>
          <Link
            href="https://github.com/stevekinney/sempiternal/blob/main/documentation/operator-reference.md"
            underline="always"
            touchTarget
          >
            Operator reference
          </Link>
        </li>
        <li>
          <Link
            href="https://github.com/stevekinney/sempiternal/blob/main/documentation/release-notes.md"
            underline="always"
            touchTarget
          >
            Release notes
          </Link>
        </li>
      </ul>
    </nav>
  </footer>
</div>

<style>
  footer {
    border-block-start: var(--cinder-border-width) solid
      var(--cinder-border-muted);
    font-size: var(--cinder-text-sm);
  }
  footer ul {
    display: flex;
    flex-wrap: wrap;
    column-gap: var(--cinder-space-4);
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .shell {
    container: app-shell / inline-size;
    max-inline-size: 1320px;
    margin-inline: auto;
    padding: var(--cinder-space-4) var(--cinder-space-4) var(--cinder-space-8);
    /* A column, not a grid, so the phone header can stay in view for the whole page. */
    display: flex;
    flex-direction: column;
    gap: var(--cinder-space-5);
  }
  /* A review open beside the list takes the viewport's right edge; the page leaves that room. The
     review is a modal sheet below 900px and takes none. It is a little narrower below 1280px. */
  @media (min-width: 900px) {
    .shell[data-review] {
      --review-width: 448px;
      padding-inline-end: max(
        var(--cinder-space-4),
        calc(
          var(--review-width) + var(--cinder-space-5) -
            (100vw - min(100vw, 1320px)) / 2
        )
      );
    }
  }
  @media (min-width: 900px) and (max-width: 1279px) {
    .shell[data-review] {
      --review-width: 384px;
    }
  }
  /* Keep the first keyboard stop inside the sticky header so it is visible at any scroll
     position. The in-page link moves focus to main. */
  .skip {
    position: absolute;
    inset-inline-start: 0;
    inset-block-start: var(--cinder-space-2);
    inline-size: 1px;
    block-size: 1px;
    overflow: hidden;
    clip-path: inset(50%);
    white-space: nowrap;
  }
  .skip:focus-visible {
    inline-size: auto;
    block-size: auto;
    overflow: visible;
    clip-path: none;
    z-index: 1;
    padding: var(--cinder-space-2) var(--cinder-space-3);
    background: var(--cinder-surface-canvas);
  }
  /* One row of app chrome. Every item centres on the row, so the brand, the scope control and the
     menu button share one centre line at every pointer. */
  .top {
    position: relative;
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
  /* On a phone the header stays in view for the whole page, and the page scrolls to a control below
     it: the room the header takes, and a small step more, is kept as scroll padding. It stands above
     every lifted control in the page (Cinder and the kit lift theirs by 4 at most, and later in the
     document a tie paints on top) and below Cinder's overlays, which start at 1000. */
  @media (max-width: 899px) {
    :global(html) {
      scroll-padding-block-start: calc(
        var(--shell-header-height, 0px) + var(--cinder-space-2)
      );
    }
    .top {
      gap: var(--cinder-space-2);
      position: sticky;
      top: 0;
      z-index: 10;
      background: var(--cinder-surface-canvas);
      padding-block-start: var(--cinder-space-2);
      margin-block-start: calc(var(--cinder-space-2) * -1);
    }
  }
  /* The menu button is in the page only to be shown where the pages are in the menu: on a phone,
     or while a review has taken the page rail's room. It sits at the end of the row. */
  .menu-anchor {
    display: none;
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
  /* Below 480px the brand and the menu button leave too little room for a long namespace, so the
     wordmark steps aside and the mark alone stands for the brand. The word stays in the page for
     assistive technology. */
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
  /* When the header has less room in text units, the scope gets a full row. The row holds the mark,
     "Choose a namespace" and the menu button in 15rem at 100% text, and in less as text grows
     because the mark does not scale, so the second row comes only with enlarged text: never at
     320px and 100%, always at 320px and 200%. The taller header scrolls with the page so enlarged
     controls leave room for the content. Keep this width equal to the scope switcher's. */
  @container app-shell (inline-size < 15.5rem) {
    .top {
      display: grid;
      grid-template-columns: minmax(0, 1fr) auto;
      row-gap: var(--cinder-space-1);
      position: relative;
      reading-flow: grid-rows;
    }
    .brand {
      grid-area: 1 / 1;
    }
    .wordmark {
      position: static;
      inline-size: auto;
      block-size: auto;
      overflow: visible;
      clip-path: none;
      font-size: var(--cinder-text-sm);
    }
    .menu-anchor {
      grid-area: 1 / 2;
    }
  }
  .body {
    display: grid;
    grid-template-columns: 250px minmax(0, 1fr);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  /* The pages stand in the menu below 900px, and below 1500px while a review is open, where the
     review beside the page leaves too little room for the page rail as well. */
  @media (max-width: 899px) {
    .menu-anchor {
      display: inline;
    }
    .body {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--cinder-space-4);
    }
    .rail {
      display: none;
    }
  }
  @media (max-width: 1499px) {
    .shell[data-review] .menu-anchor {
      display: inline;
    }
    .shell[data-review] .body {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--cinder-space-4);
    }
    .shell[data-review] .rail {
      display: none;
    }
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
  /* The page column's rhythm is the kit's `page-layout` rule: one block step between blocks, one
     section step before a section, and no container gap to stack with Cinder's section margin. */
  main {
    min-inline-size: 0;
  }
</style>

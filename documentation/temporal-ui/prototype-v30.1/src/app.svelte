<script lang="ts">
  import { Button, Segment, SegmentedControl, Text, Toggle } from '@lostgradient/cinder';
  import NavigationDrawer from './components/navigation-drawer.svelte';
  import PageNavigation from './components/page-navigation.svelte';
  import { navigationFor } from './navigation';
  import ScopeSwitcher from './components/scope-switcher.svelte';
  import RouteNotes from './components/route-notes.svelte';
  import { routeById } from './routes';
  import { pages } from './pages';
  import UncapturedRun from './components/uncaptured-run.svelte';
  import { parseHash, runTabs } from './links';
  import { runs } from './sample';
  import { deepLink, prototype, type ExampleState } from './state.svelte';
  import PageLoading from './components/page-loading.svelte';
  import { reviewExample, reviewPanel } from './components/plan-review.svelte';
  import ReviewExampleControls from './components/review-example-controls.svelte';

  // `#route` or `#route?name=value`; an unknown route shows the design page.
  const readHash = () => {
    const parsed = parseHash(location.hash);
    return routeById.has(parsed.id) ? parsed : { id: 'design', parameters: {} };
  };
  const actionIds = ['reset', 'version', 'cancel', 'terminate', 'delete', 'pause', 'export'] as const;
  // Parameters that choose shared state are applied once on arrival; the rest are read by the page.
  function apply(parameters: Record<string, string>) {
    deepLink.parameters = parameters;
    if (parameters.run && runs[parameters.run]) prototype.runId = parameters.run;
    const action = actionIds.find((item) => item === parameters.action);
    if (action) prototype.action = action;
    if (parameters.scenario === 'open-polling' || parameters.scenario === 'open-no-worker' || parameters.scenario === 'closed') prototype.scenario = parameters.scenario;
    // `moment` is the older name for the same fact: a run that is running or closed.
    if (!parameters.scenario && parameters.moment === 'closed') prototype.scenario = 'closed';
    else if (!parameters.scenario && parameters.moment === 'running' && prototype.scenario === 'closed') prototype.scenario = 'open-polling';
    if (parameters.explain === 'paused') prototype.paused = true;
    if (parameters.query !== undefined) prototype.executionsQuery = parameters.query;
    // A page opens in the state a link names, and in its loaded state otherwise.
    prototype.example = (['loading', 'empty'] as ExampleState[]).find((item) => item === parameters.state) ?? 'loaded';
  }
  const first = readHash();
  apply(first.parameters);
  let current = $state(first.id);
  let visit = $state(0);
  let showNotes = $state(true);
  let narrow = $state(false);
  // Below 1500px a review beside the list leaves the page too little room for the page rail as well,
  // so while a review is open the pages move into the menu, the way they do on a phone.
  let medium = $state(false);
  let compact = $state(false);
  const reviewOpen = $derived(reviewPanel.open && !narrow);
  const railless = $derived(narrow || (reviewOpen && medium));
  let drawerOpen = $state(false);
  let menuButton = $state<HTMLElement | null>(null);
  let connection = $state('local');
  let namespace = $state('default');

  $effect(() => {
    const onHash = () => {
      const next = readHash();
      apply(next.parameters);
      current = next.id;
      drawerOpen = false;
      visit += 1;
      // A link to one event or row scrolls to it; any other link starts at the top of the page.
      if (!next.parameters.event) document.getElementById('main')?.scrollIntoView({ block: 'start' });
    };
    window.addEventListener('hashchange', onHash);
    try {
      const stored = localStorage.getItem('temporal-ui-design:notes');
      if (stored !== null) showNotes = stored === 'true';
    } catch {
      // Storage can be unavailable; notes stay on.
    }
    const media = matchMedia('(max-width: 899px)');
    const onMedia = () => (narrow = media.matches);
    onMedia();
    media.addEventListener('change', onMedia);
    const wide = matchMedia('(max-width: 1499px)');
    const onWide = () => (medium = wide.matches);
    onWide();
    wide.addEventListener('change', onWide);
    const small = matchMedia('(max-width: 1279px)');
    const onSmall = () => (compact = small.matches);
    onSmall();
    small.addEventListener('change', onSmall);
    return () => {
      window.removeEventListener('hashchange', onHash);
      media.removeEventListener('change', onMedia);
      wide.removeEventListener('change', onWide);
      small.removeEventListener('change', onSmall);
    };
  });

  $effect(() => {
    try {
      localStorage.setItem('temporal-ui-design:notes', String(showNotes));
    } catch {
      // Storage can be unavailable; the toggle still works for this visit.
    }
  });

  // Pages that draw their own loading placeholder in the shape of their content, under their real heading.
  const drawsOwnLoading = ['task-queue', 'deployments', 'namespace-settings', 'domain-view'];
  const route = $derived(routeById.get(current)!);
  const Page = $derived(pages[current]);
  // The run pages share one selected look for their segmented controls; a drawer opens outside the page's own element, so the marker is on the document.
  $effect(() => {
    document.documentElement.toggleAttribute('data-run-page', runTabs.includes(current));
    return () => document.documentElement.removeAttribute('data-run-page');
  });
  const model = $derived(navigationFor(current, connection, namespace));
</script>

<div class="shell" data-review={reviewOpen ? '' : undefined} style:--review-width={compact ? '384px' : '448px'}>
  <header class="top">
    <div class="brand">
      <svg class="mark" viewBox="0 0 24 24" aria-hidden="true">
        <circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="2.5" />
        <circle cx="12" cy="12" r="3.5" fill="currentColor" />
      </svg>
      <span class="wordmark">Temporal</span>
    </div>
    <ScopeSwitcher bind:connection bind:namespace />
    <div class="end">
      {#if railless}
        <span bind:this={menuButton} class="menu-anchor">
          <Button iconOnly variant="ghost" size="lg" label="Pages" aria-haspopup="dialog" aria-expanded={drawerOpen} onclick={() => (drawerOpen = true)}>
            {#snippet leadingIcon()}
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16" /></svg>
            {/snippet}
          </Button>
        </span>
      {:else}
        <Text variant="caption" as="span">Design prototype, built with Cinder</Text>
        <Toggle id="design-notes" label="Design notes" bind:checked={showNotes} />
      {/if}
    </div>
  </header>

  <div class="body" class:narrow={railless}>
    {#if railless}
      <NavigationDrawer bind:open={drawerOpen} {model} bind:showNotes triggerRef={menuButton?.querySelector('button') ?? null} />
    {:else}
      <div class="rail"><PageNavigation {model} /></div>
    {/if}

    <main id="main">
      {#if route.pattern || route.shape}
        <div class="meta">
          {#if route.pattern}
            <div class="address" aria-label="Route">
              <Text variant="caption" as="span">Route</Text>
              <code>{@html route.pattern.replace(/\//g, '/<wbr>')}</code>
            </div>
          {/if}
          {#if route.shape}
            <SegmentedControl id="example-state" label="Example state" size="sm" bind:value={prototype.example}>
              <Segment value="loaded">Loaded</Segment>
              <Segment value="loading">Loading</Segment>
              {#if route.shape === 'collection'}<Segment value="empty">Empty</Segment>{/if}
            </SegmentedControl>
          {/if}
        </div>
      {/if}
      {#key `${current}:${visit}`}
        {#if runTabs.includes(current) && ((deepLink.parameters.run && !runs[deepLink.parameters.run]) || deepLink.parameters.workflow)}
          <UncapturedRun tab={current} />
        {:else if prototype.example === 'loading' && route.shape === 'detail' && !runTabs.includes(current) && !drawsOwnLoading.includes(current)}
          <PageLoading title={route.label} />
        {:else}
          <Page />
        {/if}
      {/key}
      <!-- The prototype's own controls for the page's states live here, below the page, with the notes. -->
      <section id="example-controls" class="example-controls" aria-label="Example controls" hidden={!showNotes}>
        <Text variant="caption" as="p">Design notes: these controls exist only in this prototype. They stand in for what a real host and server decide, and every state they choose can also be opened from the page's address.</Text>
      </section>
      {#if showNotes && reviewExample.mounted}<ReviewExampleControls />{/if}
      {#if showNotes && route.notes}
        <RouteNotes notes={route.notes} example={route.example} menu={route.menu} reachedFrom={route.reachedFrom} level={route.level} />
      {/if}
    </main>
  </div>
</div>

<style>
  /* Every icon-only copy control that follows a value is quiet and inline: the text's own size, no
     border, no padding box. Cinder's CopyButton has no such face yet, so the prototype sets it once
     here for every copy button, including the ones inside Cinder's identifier values. */
  :global(.cinder-copy-button[data-cinder-icon-only]) { border-color: transparent; padding: 0.1em; min-inline-size: 0; min-block-size: 0; font-size: inherit; vertical-align: middle; margin-inline-start: 0.2em; user-select: none; }
  /* A run page's empty state sits on the page's left edge, framed as an empty list with a next step,
     never floating in the middle (design rule 5). Cinder centres its own; this sets it once for every run page, including one the frame never mounts (an uncaptured run). */
  :global(.run-empty .cinder-empty-state) { align-items: flex-start; text-align: start; padding-block: var(--cinder-space-4); }
  :global(.run-empty .cinder-empty-state-action) { justify-content: flex-start; }
  /* One selected look for every segmented control: the control's own raised pill. Cinder tints the Fields/JSON switch inside a
     payload with the accent instead (a Cinder choice, so the page's two kinds of control read apart); the prototype restores the
     control's own look so a page never shows two. It is set for the run pages only; the other pages that show a payload keep Cinder's own look. */
  :global(:root[data-run-page] .cinder-payload-inspector .cinder-payload-inspector__header .cinder-segmented-control-option[data-cinder-selected]) {
    background: var(--cinder-surface-raised);
    color: var(--cinder-text-default);
    box-shadow: var(--cinder-shadow-sm), inset 0 0 0 1px var(--cinder-border-contrast);
  }
  :global(:root[data-run-page] .cinder-payload-inspector .cinder-payload-inspector__header .cinder-segmented-control-option[data-cinder-selected]:hover:not(:disabled):not([aria-disabled='true'])) {
    background: var(--cinder-surface-raised-hover);
  }
  /* A finger needs 44px. Segments take the height on a touch screen, and an icon-only copy control keeps its small face but is
     reached through a 44px hit area drawn around it, so a line of text does not grow. */
  @media (pointer: coarse) {
    :global(.cinder-segmented-control-option) { min-block-size: 44px; min-inline-size: 44px; }
    /* A payload tree's disclosure rows are controls; Cinder draws them at the height of their text. */
    :global(.cinder-payload-inspector__toggle) { min-block-size: 44px; }
    :global(.cinder-empty-state-action a.cinder-link) { padding-block: 12px; }
    /* A link that stands on a line of its own is a control, not a word in a sentence, so it gets a 44px hit area: padding on an inline link adds no height to its line. */
    :global(.cinder-breadcrumbs__link), :global(p > a.cinder-link:only-child), :global(.rail-group a), :global(.details a), :global(.follow a), :global(.now a) { padding-block: 14px; }
    /* An event link in a list is a flex item, so it is as tall as its own line plus its padding: 12px each side makes 44px with no spare. */
    :global(.events li > a) { padding-block: 12px; }
    :global(.events li) { min-block-size: 44px; align-items: center; }
    :global(.cinder-copy-button[data-cinder-icon-only]) { position: relative; z-index: 1; }
    :global(.cinder-copy-button[data-cinder-icon-only])::after { content: ''; position: absolute; inset: -16px; }
  }
  /* A payload card's count ("2 fields") sits on the label's line, not under it, so the header is one
     line tall. Cinder stacks them; the prototype sets this once for every payload card. */
  :global(.cinder-payload-inspector__title) { flex-direction: row; align-items: baseline; flex-wrap: wrap; column-gap: var(--cinder-space-2); }
  :global(.cinder-copy-button[data-cinder-icon-only] svg) { inline-size: 1em; block-size: 1em; }
  /* A linked description row keeps its chevron beside a value that wraps. Cinder's definition cell
     wraps its children, so a value longer than one line pushes the chevron onto a line of its own. */
  :global(.cinder-description-list__row[data-cinder-linked] dd) { flex-wrap: nowrap; }
  /* A raw code follows its plain sentence, small and in monospace, never in front of it. */
  /* A spotlight's value is status text, not a link: it takes the heading colour, and the tone stays on its dot and label. */
  :global(.cinder-spotlight__value) { color: var(--cinder-text-default); }
  :global(main code) { font-family: var(--cinder-font-mono); }
  /* The row a detail view belongs to is plainly marked, in a table and in a list, and stays marked under
     the pointer. Cinder paints it as an 8% tint that the hover fill replaces; the prototype sets a stronger
     tint once, for both, so the open row reads at a glance. */
  :global(.cinder-table .cinder-table__row:is([data-cinder-open], [data-cinder-current])), :global(.cinder-table .cinder-table__row:is([data-cinder-open], [data-cinder-current]):hover), :global(.cinder-selectable-row[data-cinder-selected]), :global(.cinder-selectable-row[data-cinder-selected]:hover) { background: color-mix(in oklch, var(--cinder-accent-solid), transparent var(--row-tint-clear, 84%)); }
  /* On a dark surface the same tint is faint, so the open row takes more of the accent. */
  @media (prefers-color-scheme: dark) { :global(:root:not([data-theme='light'])) { --row-tint-clear: 68%; } }
  :global(:root[data-theme='dark']) { --row-tint-clear: 68%; }
  :global(.error-code) { font-family: var(--cinder-font-mono); font-size: var(--cinder-text-xs); color: var(--cinder-text-muted); overflow-wrap: anywhere; }
  /* A phone's stacked rows share the heading's start edge: the row has no inset at its start, and a
     small one at its end that holds a copy button's touch target. Its hairline still divides it from the next. Cinder insets each row by a card's padding. */
  :global(.cinder-table[data-cinder-stack-card] .cinder-table__body .cinder-table__row) { padding-inline: 0 var(--cinder-space-2); }
  /* Prose and notes keep to a readable line, about 75 characters, like the review body. */
  :global(main p), :global(main .cinder-callout__body), :global(main [class*='section__description']) { max-inline-size: 75ch; }
  .shell {
    max-inline-size: 1320px;
    margin-inline: auto;
    padding-block: var(--cinder-space-4) var(--cinder-space-8);
    /* A column, not a grid, so the phone header can stay in view for the whole height of the page. */
    display: flex;
    flex-direction: column;
    gap: var(--cinder-space-5);
  }
  /* A review open beside the list takes the viewport's right edge; the page leaves that room. */
  .shell[data-review] { padding-inline-end: max(0px, calc(var(--review-width) + var(--cinder-space-5) - (100vw - min(100vw, 1320px)) / 2)); }
  .top {
    display: flex;
    align-items: center;
    gap: var(--cinder-space-4);
    min-block-size: calc(44px + var(--cinder-space-3) + var(--cinder-border-width));
    padding-block-end: var(--cinder-space-3);
    border-block-end: var(--cinder-border-width) solid var(--cinder-border-muted);
  }
  .brand {
    display: flex;
    align-items: center;
    gap: var(--cinder-space-2);
    color: var(--cinder-accent-text);
    flex: none;
  }
  @media (max-width: 899px) {
    /* The menu button stays reachable, and closing the drawer returns focus to a button that is
       already on screen, so the page keeps its scroll position. */
    .top {
      gap: var(--cinder-space-2);
      position: sticky;
      top: 0;
      z-index: 1;
      background: var(--cinder-surface-canvas);
      padding-block-start: var(--cinder-space-2);
      margin-block-start: calc(var(--cinder-space-2) * -1);
    }
    .end { gap: var(--cinder-space-2); }
  }
  .mark { inline-size: 24px; block-size: 24px; flex: none; }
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
  .end {
    margin-inline-start: auto;
    display: flex;
    align-items: center;
    gap: var(--cinder-space-4);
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
  main {
    min-inline-size: 0;
    display: grid;
    gap: var(--cinder-space-6);
    align-content: start;
  }
  /* The strip shows only while a page has put controls in it. */
  .example-controls { display: grid; gap: var(--cinder-space-3); }
  .example-controls:not(:has(.examples)) { display: none; }
  .address {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: baseline;
    min-inline-size: 0;
  }
  .meta { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: var(--cinder-space-2) var(--cinder-space-5); }
  .address code {
    font-family: var(--cinder-font-mono);
    font-size: var(--cinder-text-sm);
    color: var(--cinder-text-muted);
    min-inline-size: 0;
  }
  /* On a phone the prototype's own controls follow the page, so the title is the first thing read. */
  @media (max-width: 899px) { .meta { order: 2; } }
</style>

<script lang="ts">
  import { Text } from '@lostgradient/cinder';
  import type { Snippet } from 'svelte';
  import type { ConnectionProfile } from '#lib/server/profiles.js';
  import ConnectionSwitcher from './connection-switcher.svelte';
  import Navigation from './navigation.svelte';
  import NamespaceSwitcher from './namespace-switcher.svelte';
  import { buildNavigation } from './navigation-model.js';
  import { scopeOf } from './scope.js';
  import { connectionTarget, namespaceTarget } from './switching.js';
  import { MediaQuery } from 'svelte/reactivity';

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
  const groups = $derived(buildNavigation(scope));
  const narrow = new MediaQuery('max-width: 899px', false);
</script>

<div class="shell">
  <header class="top">
    <div class="brand">
      <Text variant="h4" as="span">Temporal</Text>
    </div>
    <div class="switchers">
      <ConnectionSwitcher
        {profiles}
        connectionId={scope.connectionId}
        onChoose={(id) => navigate(connectionTarget(id))}
      />
      <NamespaceSwitcher
        connectionId={scope.connectionId}
        namespace={scope.namespace}
        onChoose={(name) =>
          scope.connectionId !== undefined &&
          navigate(namespaceTarget(pathname, scope.connectionId, name))}
      />
    </div>
  </header>

  <div class="body" class:narrow={narrow.current}>
    <div class="rail"><Navigation {groups} /></div>
    <main id="main">{@render children()}</main>
  </div>
</div>

<style>
  .shell {
    max-inline-size: 1320px;
    margin-inline: auto;
    padding: var(--cinder-space-4) var(--cinder-space-4) var(--cinder-space-8);
    display: grid;
    gap: var(--cinder-space-5);
  }
  .top {
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    justify-content: space-between;
    gap: var(--cinder-space-3);
  }
  /* The switchers stack a label above each control and end on the control row, so the brand takes
     the control's height and centres in it. The token follows Cinder's touch sizing, so the brand
     stays on the controls' centre line at every pointer. */
  .brand {
    display: flex;
    align-items: center;
    min-block-size: var(--cinder-control-height-sm);
  }
  .switchers {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
    min-inline-size: 0;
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
  .narrow .rail {
    position: static;
    max-block-size: none;
  }
  main {
    min-inline-size: 0;
    display: grid;
    gap: var(--cinder-space-6);
    align-content: start;
  }
</style>

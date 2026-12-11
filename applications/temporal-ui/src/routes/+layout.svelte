<script lang="ts">
  import '../app.css';
  import '@lostgradient/cinder';
  import { onMount, type Snippet } from 'svelte';
  import { goto } from '$app/navigation';
  import { page } from '$app/state';
  import { setTemporalTransport } from 'temporal-svelte';
  import { setTemporalUiHost } from '@temporal-toolkit/components';
  import { createHttpTransport } from 'sempiternal-web/http';
  import type { LayoutData } from './$types';
  import { installCinderGuards } from '#lib/guards.js';
  import { createHost } from '#lib/host.js';
  import Shell from '#lib/shell/shell.svelte';
  import { scopeOf } from '#lib/shell/scope.js';

  let { data, children }: { data: LayoutData; children: Snippet } = $props();

  onMount(installCinderGuards);
  // Marks the document once the app is interactive. A control used before this point has no
  // handler yet, so browser tests wait for it before they interact.
  onMount(() => {
    document.documentElement.dataset.temporalUiHydrated = '';
  });

  const pathname = $derived(page.url.pathname);
  const scope = $derived(scopeOf(pathname));
  // A route with no connection (the chooser, the root) reads through the first profile.
  const connectionId = $derived(
    scope.connectionId ?? data.profiles[0]?.id ?? 'local',
  );

  const transport = $derived(
    createHttpTransport({
      endpoint: `/temporal/${encodeURIComponent(connectionId)}`,
      context: { connectionId, authorizationKey: data.authorizationKey },
    }),
  );
  setTemporalTransport(() => transport);

  function setSearch(partial: Record<string, string | undefined>) {
    const next = new URL(page.url.href);
    for (const [name, value] of Object.entries(partial)) {
      if (value === undefined) next.searchParams.delete(name);
      else next.searchParams.set(name, value);
    }
    void goto(next, { replace: true, reset: false });
  }

  setTemporalUiHost(() =>
    createHost({
      connectionId,
      namespace: scope.namespace,
      search: () => page.url.searchParams,
      navigate: (href, options) =>
        void goto(href, { replace: options?.replace === true }),
      setSearch,
    }),
  );
</script>

<Shell profiles={data.profiles} {pathname} navigate={(href) => void goto(href)}>
  {@render children()}
</Shell>

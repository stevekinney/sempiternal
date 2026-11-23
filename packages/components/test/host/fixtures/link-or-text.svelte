<script lang="ts">
  import {
    getTemporalUiHost,
    resolveLink,
    setTemporalUiHost,
  } from '../../../src/host/index.js';
  import type { PageLinks } from '../../../src/generated/links.js';

  // A fixture, because no page exists yet: it provides a host and renders a link only when the host
  // supplies a builder for the page and the builder returns a string.
  let { links }: { links: PageLinks } = $props();
  setTemporalUiHost(() => ({
    scope: { connectionId: 'local' },
    links,
    navigate: () => {},
    search: new URLSearchParams(),
    setSearch: () => {},
  }));
  const host = getTemporalUiHost();
  const href = $derived(resolveLink(host().links, 'connections', {}));
</script>

{#if href}<a data-testid="subject" {href}>Connections</a>{:else}<span
    data-testid="subject"
  >
    Connections
  </span>{/if}

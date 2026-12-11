<script lang="ts">
  import type { OperationTransport } from 'sempiternal-web';
  import { setTemporalUiHost } from '../../../../src/host/index.js';
  import type { PageLinks } from '../../../../src/generated/links.js';
  import ConnectionsPage from '../../../../src/pages/connections/connections-page.svelte';
  import type { ConnectionProfile } from '../../../../src/pages/connections/types.js';

  // A host for the page under test: the first profile is the scoped connection, and every page
  // link the host offers is a plain path.
  let {
    profiles,
    transportFor,
    links = {},
  }: {
    profiles: ConnectionProfile[];
    transportFor: (connectionId: string) => OperationTransport;
    links?: PageLinks;
  } = $props();

  setTemporalUiHost(() => ({
    scope: { connectionId: profiles[0]?.id ?? 'local' },
    links,
    navigate: () => {},
    search: new URLSearchParams(),
    setSearch: () => {},
  }));
</script>

<ConnectionsPage {profiles} {transportFor} profilesFile="/profiles.json" />

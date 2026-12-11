<script lang="ts">
  import { setTemporalTransport } from 'temporal-svelte';
  import type { OperationTransport } from 'sempiternal-web';
  import type { PageLinks } from '../../../../src/generated/links.js';
  import { setTemporalUiHost } from '../../../../src/host/context.js';
  import ClustersPage from '../../../../src/pages/clusters/index.js';

  let {
    transport,
    links = {},
  }: {
    transport: OperationTransport;
    links?: PageLinks;
  } = $props();

  setTemporalTransport(() => transport);
  setTemporalUiHost(() => ({
    scope: { connectionId: 'local' },
    links,
    navigate: () => {},
    search: new URLSearchParams(),
    setSearch: () => {},
  }));
</script>

<ClustersPage />

<script lang="ts">
  import { setTemporalTransport } from 'temporal-svelte';
  import type { OperationTransport } from 'sempiternal-web';
  import type { PageLinks } from '../../../../src/generated/links.js';
  import { setTemporalUiHost } from '../../../../src/host/context.js';
  import NexusEndpointsPage from '../../../../src/pages/nexus-endpoints/index.js';

  let {
    transport,
    links = {},
    endpointId,
  }: {
    transport: OperationTransport;
    links?: PageLinks;
    endpointId?: string;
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

<NexusEndpointsPage {endpointId} />

<script lang="ts">
  import { setTemporalTransport } from 'temporal-svelte';
  import type { OperationTransport } from 'sempiternal-web';
  import { setTemporalUiHost } from '../../../../src/host/context.js';
  import NamespacesPage from '../../../../src/pages/namespaces/namespaces-page.svelte';

  let {
    transport,
    withLinks = true,
  }: { transport: OperationTransport; withLinks?: boolean } = $props();

  setTemporalTransport(() => transport);
  setTemporalUiHost(() => ({
    scope: { connectionId: 'local' },
    links: withLinks
      ? {
          attention: ({ connectionId, namespace }) =>
            `/connections/${connectionId}/namespaces/${namespace}`,
          'command-journal': ({ connectionId }) =>
            `/connections/${connectionId}/command-journal`,
        }
      : {},
    navigate: () => {},
    search: new URLSearchParams(),
    setSearch: () => {},
  }));
</script>

<NamespacesPage />

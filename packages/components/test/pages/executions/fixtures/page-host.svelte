<script lang="ts">
  import { setTemporalTransport } from 'temporal-svelte';
  import type { OperationTransport } from 'sempiternal-web';
  import type { PageLinks } from '../../../../src/generated/links.js';
  import { setTemporalUiHost } from '../../../../src/host/context.js';
  import ExecutionsPage from '../../../../src/pages/executions/index.js';

  let {
    transport,
    links = {},
    search = '',
    setSearch = () => {},
  }: {
    transport: OperationTransport;
    links?: PageLinks;
    /** The address's search parameters, such as `query=...`. */
    search?: string;
    setSearch?: (partial: Record<string, string | undefined>) => void;
  } = $props();

  setTemporalTransport(() => transport);
  setTemporalUiHost(() => ({
    scope: { connectionId: 'local', namespace: 'orders' },
    links,
    navigate: () => {},
    search: new URLSearchParams(search),
    setSearch,
  }));
</script>

<ExecutionsPage />

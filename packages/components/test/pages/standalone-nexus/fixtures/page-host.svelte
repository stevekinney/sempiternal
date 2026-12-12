<script lang="ts">
  import { setTemporalTransport } from 'temporal-svelte';
  import type { OperationTransport } from 'sempiternal-web';
  import type { PageLinks } from '../../../../src/generated/links.js';
  import { setTemporalUiHost } from '../../../../src/host/context.js';
  import StandaloneNexusPage from '../../../../src/pages/standalone-nexus/index.js';

  let {
    transport,
    links = {},
    operationId,
    runId,
    namespace = 'payments',
  }: {
    transport: OperationTransport;
    links?: PageLinks;
    operationId: string;
    runId: string;
    /** `null` is a host that grants no namespace. */
    namespace?: string | null;
  } = $props();

  setTemporalTransport(() => transport);
  setTemporalUiHost(() => ({
    scope:
      namespace === null
        ? { connectionId: 'local' }
        : { connectionId: 'local', namespace },
    links,
    navigate: () => {},
    search: new URLSearchParams(),
    setSearch: () => {},
  }));
</script>

<StandaloneNexusPage {operationId} {runId} />

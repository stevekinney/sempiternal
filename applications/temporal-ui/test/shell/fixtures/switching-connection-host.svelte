<script lang="ts">
  import { setTemporalTransport } from 'temporal-svelte';
  import type { OperationTransport } from 'temporal-web';
  import NamespaceSwitcher from '../../../src/lib/shell/namespace-switcher.svelte';

  let { transports }: { transports: Record<string, OperationTransport> } =
    $props();

  // Mirrors the layout: the connection comes from the route and the transport follows it.
  let connectionId = $state('local');
  const transport = $derived(transports[connectionId] as OperationTransport);
  setTemporalTransport(() => transport);
</script>

<button type="button" onclick={() => (connectionId = 'second')}>
  Switch connection
</button>
<NamespaceSwitcher {connectionId} namespace="default" onChoose={() => {}} />

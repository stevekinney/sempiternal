<script lang="ts">
  import { setTemporalTransport } from 'temporal-svelte';
  import type { OperationTransport } from 'sempiternal-web';
  import type { ConnectionProfile } from '../../../src/lib/server/profiles.js';
  import ScopeSwitcher from '../../../src/lib/shell/scope-switcher.svelte';

  let {
    transports,
    profiles,
    connectionId,
    namespace,
    onChooseConnection,
    onChooseNamespace,
  }: {
    transports: Record<string, OperationTransport>;
    profiles: ConnectionProfile[];
    connectionId?: string;
    namespace?: string;
    onChooseConnection: (connectionId: string) => void;
    onChooseNamespace: (namespace: string) => void;
  } = $props();

  // Mirrors the layout: the connection comes from the route and the transport follows it.
  let switched = $state<string | undefined>();
  const current = $derived(switched ?? connectionId);
  const transport = $derived(
    transports[current ?? 'local'] as OperationTransport,
  );
  setTemporalTransport(() => transport);
</script>

<button type="button" onclick={() => (switched = 'second')}>
  Switch connection
</button>
<ScopeSwitcher
  {profiles}
  connectionId={current}
  {namespace}
  {onChooseConnection}
  {onChooseNamespace}
/>

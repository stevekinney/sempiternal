<script lang="ts">
  import { setTemporalTransport } from 'temporal-svelte';
  import type { OperationTransport } from 'temporal-web';
  import NamespaceSwitcher from '../../../src/lib/shell/namespace-switcher.svelte';

  let {
    transport,
    namespace,
    onChoose,
  }: {
    transport: OperationTransport;
    namespace?: string;
    onChoose: (namespace: string) => void;
  } = $props();
  setTemporalTransport(() => transport);
</script>

<NamespaceSwitcher connectionId="local" {namespace} {onChoose} />

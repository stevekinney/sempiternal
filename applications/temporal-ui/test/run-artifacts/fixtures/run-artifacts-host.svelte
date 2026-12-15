<script lang="ts">
  import { setTemporalTransport } from 'temporal-svelte';
  import type { OperationTransport } from 'sempiternal-web';
  import RunArtifacts from '../../../src/lib/run-artifacts/run-artifacts.svelte';
  import type { RunReference } from '../../../src/lib/run-artifacts/run-artifacts.js';

  let {
    run,
    execute,
  }: { run: RunReference; execute: OperationTransport['execute'] } = $props();
  const transport = {
    context: { connectionId: 'local', authorizationKey: 'k' },
    execute: (...parameters: Parameters<OperationTransport['execute']>) =>
      execute(...parameters),
  } as OperationTransport;
  setTemporalTransport(() => transport);
</script>

<RunArtifacts {run} />

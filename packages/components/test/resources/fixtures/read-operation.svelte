<script lang="ts">
  import { workflowOperations } from 'sempiternal-web';
  import type { OperationTransport } from 'sempiternal-web';
  import { createReadOperation } from '../../../src/resources/read-operation.svelte.js';
  import type { Controls } from '../controls.svelte.js';

  let {
    controls,
    transport,
  }: { controls: Controls; transport: OperationTransport } = $props();

  const resource = createReadOperation({
    operation: workflowOperations.count,
    transport: () => transport,
    scope: () => ({
      connectionId: controls.connectionId,
      namespace: controls.namespace,
    }),
    readInput: () => ({
      criteria: { namespace: controls.namespace, query: '' },
    }),
  });
  $effect(() => resource.activate());
</script>

<output data-testid="result">
  {resource.result === undefined
    ? 'none'
    : JSON.stringify(resource.result.data)}
</output>
<output data-testid="loading">{resource.isInitialLoading}</output>
<output data-testid="refresh-error">
  {resource.refreshError?.code ?? 'none'}
</output>
<output data-testid="initial-error">
  {resource.initialError?.code ?? 'none'}
</output>
<button onclick={() => resource.refresh().catch(() => undefined)}>
  Refresh
</button>

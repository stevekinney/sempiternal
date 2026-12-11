<script lang="ts">
  import { setTemporalTransport } from 'temporal-svelte';
  import type { OperationTransport } from 'sempiternal-web';
  import { setTemporalUiHost } from '../../../../src/host/context.js';
  import WorkflowChainPage from '../../../../src/pages/workflow-chain/workflow-chain-page.svelte';

  let {
    transport,
    workflowId,
    withLinks = true,
  }: {
    transport: OperationTransport;
    workflowId: string;
    withLinks?: boolean;
  } = $props();

  setTemporalTransport(() => transport);
  setTemporalUiHost(() => ({
    scope: { connectionId: 'local', namespace: 'default' },
    links: withLinks
      ? {
          'run-now': ({ workflowId, runId }) => `/runs/${workflowId}/${runId}`,
        }
      : {},
    navigate: () => {},
    search: new URLSearchParams(),
    setSearch: () => {},
  }));
</script>

<WorkflowChainPage {workflowId} />

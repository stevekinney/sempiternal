<script lang="ts">
  // The runs behind a view, each with what its own exact-Run read said. A row that read as not
  // authorized or not found stays a row of the view, so one refusal never hides the others.
  import { Badge } from '@lostgradient/cinder';
  import FitTable from '../../../components/fit-table.svelte';
  import { type EnrichedRow } from '../resources/attention-views.svelte.js';

  let {
    view,
    rows,
    runHref,
  }: {
    view: string;
    rows: EnrichedRow[];
    runHref: (row: EnrichedRow) => string | undefined;
  } = $props();

  const codeLabel: Record<string, string> = {
    FORBIDDEN: 'Not authorized',
    NOT_FOUND: 'Not found',
    UNAVAILABLE: 'Unavailable',
    DEADLINE_EXCEEDED: 'Timed out',
  };
  const tableRows = $derived(
    rows.map((row) => ({
      id: row.runId,
      workflowId: row.workflowId,
      workflowIdHref: runHref(row) ?? '',
      type: row.workflowType,
      details: row.detail,
    })),
  );
</script>

<FitTable
  caption={`First runs of the view ${view}, with exact-Run details`}
  columns={[
    {
      key: 'workflowId',
      label: 'Workflow ID',
      rowHeader: true,
      monospace: true,
      sizing: 'content',
    },
    { key: 'type', label: 'Type', monospace: true, sizing: 'content' },
    { key: 'details', label: 'Details', custom: true, sizing: 'fill' },
  ]}
  rows={tableRows}
>
  {#snippet cell({ row })}
    {@const detail = row.details as EnrichedRow['detail']}
    {#if detail.state === 'observed'}
      {detail.text}
    {:else if detail.state === 'unavailable'}
      <Badge
        size="sm"
        variant={detail.code === 'FORBIDDEN' ? 'warning' : 'neutral'}
      >
        {codeLabel[detail.code] ?? detail.code}
      </Badge>
    {:else}
      <span class="muted">Not requested</span>
    {/if}
  {/snippet}
</FitTable>

<style>
  .muted {
    color: var(--cinder-text-muted);
  }
</style>

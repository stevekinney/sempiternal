<script lang="ts">
  // The runs behind a view, each with what its own exact-Run read said. A row that read as not
  // authorized or not found stays a row of the view, so one refusal never hides the others.
  import { Badge, Text } from '@lostgradient/cinder';
  import FitTable from '../../../components/fit-table.svelte';
  import {
    enrichmentMaximum,
    type EnrichedRow,
  } from '../resources/attention-views.svelte.js';

  let {
    view,
    rows,
    pageSize,
    runHref,
  }: {
    view: string;
    rows: EnrichedRow[];
    pageSize: number;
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
    },
    { key: 'type', label: 'Type' },
    { key: 'details', label: 'Exact-Run details', custom: true },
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
<Text variant="caption" as="p">
  The view run describes up to {enrichmentMaximum} rows of its page, one exact Run
  at a time, so a row can be not authorized or not found on its own and stays a row
  of the view. This shows the first {rows.length}{pageSize > rows.length
    ? ` of ${pageSize}`
    : ''}. The page and its continuation are the same without details.
</Text>

<style>
  .muted {
    color: var(--cinder-text-muted);
  }
</style>

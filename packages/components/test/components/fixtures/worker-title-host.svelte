<script lang="ts">
  // A worker's title as the Workers list and the pollers table draw it: the row header of a
  // `FitTable` whose column bands its own lines.
  import FitTable from '../../../src/components/fit-table.svelte';
  import WorkerTitle from '../../../src/components/worker-title.svelte';

  let {
    workerKey,
    href,
    identity,
    breakable = false,
  }: {
    workerKey: string;
    href?: string;
    identity?: string;
    breakable?: boolean;
  } = $props();
</script>

<FitTable
  caption="Workers"
  columns={[
    {
      key: 'key',
      label: 'Worker',
      rowHeader: true,
      custom: true,
      selfBanded: true,
    },
    { key: 'state', label: 'Status' },
  ]}
  rows={[{ id: 'one', key: workerKey, state: 'Running' }]}
>
  {#snippet cell({ value })}
    <WorkerTitle workerKey={String(value)} {href} {identity} {breakable} />
  {/snippet}
</FitTable>

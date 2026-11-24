<script lang="ts">
  // Read-only rows in Cinder's `fit` Table, which wraps long values and stacks into a list of rows
  // on a narrow container instead of scrolling sideways. A row may carry `<key>Href` to make that
  // cell a link.
  import type { Snippet } from 'svelte';
  import { Link, Table } from '@lostgradient/cinder';

  type Column = {
    key: string;
    label: string;
    rowHeader?: boolean;
    monospace?: boolean;
    /** Rendered by the `cell` snippet. */
    custom?: boolean;
    /**
     * Marks a column of form controls or buttons, passed to Cinder's `Table.Cell controls`. `true`
     * stretches each control to the column's width; `'fit'` keeps a control's own size. Either one
     * gives the controls a line of their own when the table stacks, so a row link cannot cover them.
     */
    controls?: boolean | 'fit';
  };
  let {
    caption,
    columns,
    rows,
    onLinkClick,
    cell,
    linkedId,
  }: {
    caption: string;
    columns: Column[];
    rows: Record<string, unknown>[];
    onLinkClick?: (row: Record<string, unknown>, key: string) => void;
    cell?: Snippet<
      [{ row: Record<string, unknown>; key: string; value: unknown }]
    >;
    /** The row a link named: it is marked and scrolled into view when the page opens. */
    linkedId?: string;
  } = $props();

  let root = $state<HTMLElement>();
  $effect(() => {
    if (linkedId === undefined) return;
    const frame = requestAnimationFrame(() =>
      root
        ?.querySelector('tr[data-linked]')
        ?.scrollIntoView({ block: 'center' }),
    );
    return () => cancelAnimationFrame(frame);
  });
</script>

<div class="fit" bind:this={root}>
  <Table {caption} fit stackBelow="640px">
    <Table.Header>
      <Table.Row>
        {#each columns as column (column.key)}<Table.HeaderCell>
            {column.label}
          </Table.HeaderCell>{/each}
      </Table.Row>
    </Table.Header>
    <Table.Body>
      {#each rows as row, index (String(row.id ?? index))}
        {#snippet cells()}
          {#each columns as column (column.key)}
            <Table.Cell
              as={column.rowHeader ? 'th' : 'td'}
              controls={column.controls ?? false}
            >
              {#if cell && column.custom}{@render cell({
                  row,
                  key: column.key,
                  value: row[column.key],
                })}{:else if row[`${column.key}Href`]}<Link
                  href={String(row[`${column.key}Href`])}
                  onclick={() => onLinkClick?.(row, column.key)}
                >
                  {String(row[column.key] ?? '')}
                </Link>{:else if column.monospace}<code class="value">
                  {String(row[column.key] ?? '')}
                </code>{:else}{String(row[column.key] ?? '')}{/if}
            </Table.Cell>
          {/each}
        {/snippet}
        {#if linkedId !== undefined && String(row.id) === linkedId}
          <Table.Row aria-current="true" data-linked="">
            {@render cells()}
          </Table.Row>
        {:else}
          <Table.Row>{@render cells()}</Table.Row>
        {/if}
      {/each}
    </Table.Body>
  </Table>
</div>

<style>
  /* The row a link named reads as selected, the way a selected row does elsewhere in Cinder. The
     fill is on the row, not its cells: on a phone each cell is its own block, and filling them
     leaves unpainted gaps between them and starts inside the row's own edges. */
  .fit :global(tr[data-linked]) {
    background: var(--cinder-selected-background);
  }
  .value {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
</style>

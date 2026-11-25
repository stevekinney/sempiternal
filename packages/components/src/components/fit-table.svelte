<script lang="ts">
  // Read-only rows in Cinder's `fit` Table, which wraps long values and stacks into a list of rows
  // on a narrow container instead of scrolling sideways. A row may carry `<key>Href` to make that
  // cell a link. A review opens as a child row right under the row it belongs to, which is
  // highlighted, so it reads as that row's child and never as a separate block beside the table.
  import type { Snippet } from 'svelte';
  import { Link, Table } from '@lostgradient/cinder';

  type Column = {
    key: string;
    label: string;
    /** Share of the width, such as `30%`, for a column that must not wrap. It applies where the table is a table. */
    width?: string;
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
    reviewId,
    review,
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
    /** The row whose plan is under review. It is highlighted, and `review` opens in a row right under it. */
    reviewId?: string | null;
    /** The review itself, drawn as a child row that spans the table. */
    review?: Snippet;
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
        {#each columns as column (column.key)}<Table.HeaderCell
            style={column.width ? `--column-width: ${column.width}` : undefined}
          >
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
        {#if reviewId && review && String(row.id) === reviewId}
          <Table.Row aria-current="true" data-reviewing="">
            {@render cells()}
          </Table.Row>
          <Table.Row data-review="">
            <Table.Cell as="td" colspan={columns.length}>
              {@render review()}
            </Table.Cell>
          </Table.Row>
        {:else if linkedId !== undefined && String(row.id) === linkedId}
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
  /* The row a link named, or the row under review, reads as selected, the way a selected row does
     elsewhere in Cinder. The fill is on the row, not its cells: on a phone each cell is its own
     block, and filling them leaves unpainted gaps between them. */
  .fit :global(tr[data-linked]),
  .fit :global(tr[data-reviewing]),
  .fit :global(tr[data-review]) {
    background: var(--cinder-selected-background);
  }
  /* A row under review and its review are one block: no line between them, and the review's cell
     takes no inset of its own, so the review reads as that row's child. */
  .fit :global(tr[data-reviewing]),
  .fit :global(tr[data-reviewing] > *) {
    border-block-end-color: transparent;
  }
  .fit :global(tr[data-review] > td) {
    padding: 0;
  }

  /* On a phone the rows are flat lines between hairlines. Cinder insets each row's text 16px from
     its hairlines, which left the text 16px in from the page heading above it. The text takes the
     heading's edge in every table that stacks, and a highlighted row grows its tint out past that
     edge so the text stays on it. */
  .fit
    :global(
      .cinder-table[data-cinder-stack-card]
        .cinder-table__body
        .cinder-table__row
    ) {
    padding-inline: 0;
  }
  .fit
    :global(.cinder-table-scroll:has(> .cinder-table[data-cinder-stack-card])) {
    margin-inline: calc(var(--cinder-space-3) * -1);
    inline-size: calc(100% + var(--cinder-space-3) * 2);
    padding-inline: var(--cinder-space-3);
    box-sizing: border-box;
  }
  .fit
    :global(
      .cinder-table[data-cinder-stack-card]
        .cinder-table__body
        .cinder-table__row:is([data-linked], [data-reviewing], [data-review])
    ) {
    /* The tint is drawn one step out to each side with a shadow, which takes no room and so moves
       nothing: the text stays on the heading's edge and the scroll box's padding holds the tint. */
    box-shadow:
      calc(var(--cinder-space-3) * -1) 0 0 0 var(--cinder-selected-background),
      var(--cinder-space-3) 0 0 0 var(--cinder-selected-background);
  }
  .fit
    :global(
      .cinder-table[data-cinder-stack-card] tr[data-review] > td::before
    ) {
    content: none;
  }
  /* A column width applies where the table is a table; below that the rows stack and need none. */
  @media (min-width: 900px) {
    .fit :global(thead th[style*='--column-width']) {
      inline-size: var(--column-width);
    }
  }
  .value {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
</style>

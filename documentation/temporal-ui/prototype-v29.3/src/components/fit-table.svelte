<script lang="ts">
  // Read-only rows in Cinder's `fit` Table, which wraps long values and stacks into a list of rows
  // on a narrow container instead of scrolling sideways. DataTable cannot pass `fit` through.
  import type { Snippet } from 'svelte';
  import { Link, Table } from '@lostgradient/cinder';
  // A row may carry `<key>Href` to make that cell a link.

  type Column = { key: string; label: string; /** Share of the width, such as `30%`, for a column that must not wrap. */ width?: string; rowHeader?: boolean; monospace?: boolean; align?: string; /** Rendered by the `cell` snippet. */ custom?: boolean; /** Dropped while a review is open beside the list, so the table stays a table; `narrow` drops it only below 1100px. */ optional?: boolean | 'narrow' };
  let {
    caption,
    columns,
    rows,
    onLinkClick,
    cell,
    linkedId,
    reviewId,
  }: {
    caption: string;
    columns: Column[];
    rows: Record<string, unknown>[];
    onLinkClick?: (row: Record<string, unknown>, key: string) => void;
    /** Draws the cells of columns marked `custom`. */
    cell?: Snippet<[{ row: Record<string, unknown>; key: string; value: unknown }]>;
    /** The row a deep link named: it is marked, and scrolled into view when the page opens. */
    linkedId?: string;
    /** The row whose plan is under review. Only that row is marked, with Cinder's current-row tint; the review opens beside the list. */
    reviewId?: string | null;
  } = $props();

  $effect(() => {
    if (linkedId === undefined) return;
    requestAnimationFrame(() => document.querySelector('tr[data-linked]')?.scrollIntoView({ block: 'center' }));
  });
</script>

<Table {caption} fit stackBelow={reviewId ? '400px' : '640px'} data-reviewing-table={reviewId ? '' : undefined}>
  <Table.Header>
    <Table.Row>
      {#each columns as column (column.key)}<Table.HeaderCell data-optional={column.optional === 'narrow' ? 'narrow' : column.optional ? '' : undefined} style={column.width ? `--column-width: ${column.width}` : undefined}>{column.label}</Table.HeaderCell>{/each}
    </Table.Row>
  </Table.Header>
  <Table.Body>
    {#each rows as row, index (String(row.id ?? index))}
      {#snippet cells()}
        {#each columns as column (column.key)}
          <Table.Cell as={column.rowHeader ? 'th' : 'td'} data-optional={column.optional === 'narrow' ? 'narrow' : column.optional ? '' : undefined}>
            {#if cell && column.custom}{@render cell({ row, key: column.key, value: row[column.key] })}{:else if row[`${column.key}Href`]}<Link href={String(row[`${column.key}Href`])} onclick={() => onLinkClick?.(row, column.key)}>{#if column.rowHeader}<code class="value">{String(row[column.key] ?? '')}</code>{:else}{String(row[column.key] ?? '')}{/if}</Link>{:else if column.monospace || column.rowHeader}<code class="value">{String(row[column.key] ?? '')}</code>{:else}{String(row[column.key] ?? '')}{/if}
          </Table.Cell>
        {/each}
      {/snippet}
      {#if reviewId && String(row.id) === reviewId}
        <Table.Row current data-reviewing="">{@render cells()}</Table.Row>
      {:else if linkedId !== undefined && String(row.id) === linkedId}
        <Table.Row aria-current="true" data-linked="">{@render cells()}</Table.Row>
      {:else}
        <Table.Row>{@render cells()}</Table.Row>
      {/if}
    {/each}
  </Table.Body>
</Table>

<style>
  /* The row a link named reads as selected, the way a current row does in Cinder's Table. */
  :global(tr[data-linked] > *) { background: var(--cinder-selected-background); }
  :global(.cinder-table[data-cinder-stack-card] tr[data-linked]) { background: var(--cinder-selected-background); padding-inline: var(--cinder-space-3); }
  :global(.cinder-table[data-cinder-stack-card] tr[data-linked] > *) { background: transparent; }
  /* A row's action shows its whole label: the column widens to the button instead of clipping it. */
  :global(.cinder-table td .cinder-button) { min-inline-size: max-content; }
  /* A column width applies where the table is a table; below that the rows stack and need none. */
  @media (min-width: 900px) { :global(thead th[style*='--column-width']) { inline-size: var(--column-width); } }
  /* While a review is open beside the list the table keeps its columns and drops the optional ones. */
  @media (min-width: 900px) { :global(.cinder-table[data-reviewing-table] [data-optional='']) { display: none; } }
  @media (min-width: 900px) and (max-width: 1099px) { :global(.cinder-table[data-reviewing-table] [data-optional='narrow']) { display: none; } }
  /* Cinder's Table marks a current row with an 8% accent tint and no leading accent. That is too faint beside a
     review, so the prototype strengthens the tint on the row under review. A stripe is not drawn: the table's
     surface is rounded, and Cinder has no leading accent for a current row (reported as a Cinder gap). */
  :global(.cinder-table .cinder-table__row[data-reviewing]), :global(.cinder-table .cinder-table__row[data-reviewing]:hover) { background: color-mix(in oklch, var(--cinder-accent-solid), transparent 82%); }
  /* While a review is open an identifier stays whole where the table is a table. */
  :global(.cinder-table[data-reviewing-table]:not([data-cinder-stack-card]) .value) { white-space: nowrap; }
  /* The last column keeps its button clear of the table's edge. */
  :global(.cinder-table:not([data-cinder-stack-card]) td:last-child .cinder-button) { margin-inline-end: var(--cinder-space-2); }
  /* An identifier is one token: it wraps only between whole identifiers, never at a hyphen, and a row identifier is regular weight. */
  :global(.cinder-table th[scope='row']), :global(.cinder-table th[scope='row'] a) { font-weight: 400; }
  .value {
    overflow-wrap: anywhere;
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
</style>

<script lang="ts">
  // Read-only rows in Cinder's `fit` Table, which wraps long values and stacks into a list of rows
  // on a narrow container instead of scrolling sideways. A row may carry `<key>Href` to make that
  // cell a link. A review opens in a drawer beside the list (`PlanReview`), never inside the table:
  // the row it belongs to is marked as the current row and nothing else is tinted. While a review
  // is open the table keeps its columns and drops the ones marked `optional`, so it stays a table
  // at 1000px instead of stacking. Between 640px and 900px it drops the `tablet` columns even when
  // no review is open, so a row's action is never clipped by the table's edge.
  import type { Snippet } from 'svelte';
  import { Link, Table } from '@lostgradient/cinder';

  type Column = {
    key: string;
    label: string;
    /** Share of the width, such as `30%`, for a column that must not wrap. It applies where the table is a table. */
    width?: string;
    rowHeader?: boolean;
    monospace?: boolean;
    /**
     * The row header is an identifier drawn by the `cell` snippet, so `monospace` cannot say so. A
     * stacked card then names its kind above it, as it does for a monospace row header.
     */
    identifier?: boolean;
    /** Rendered by the `cell` snippet. */
    custom?: boolean;
    /**
     * A column of prose: it takes the width the columns of short values leave and wraps. Left out,
     * a column whose every value is a short string or number is sized to its content. Say `prose`
     * for a custom cell that draws more than its value (a badge and a sentence).
     */
    prose?: boolean;
    /**
     * Marks a column of form controls or buttons, passed to Cinder's `Table.Cell controls`. `true`
     * stretches each control to the column's width; `'fit'` keeps a control's own size. Either one
     * gives the controls a line of their own when the table stacks, so a row link cannot cover them.
     */
    controls?: boolean | 'fit';
    /**
     * Hidden (`display: none`, header and cells together) while a review is open beside the list,
     * so the table stays a table. `'narrow'` hides it only below 1100px, `true` at every width.
     */
    optional?: boolean | 'narrow';
    /**
     * Hidden from 640px to 899px while the table is still a table, with or without a review open,
     * so a row's whole action label is never clipped by the table's edge at tablet width. `'wide'`
     * keeps it hidden up to 1099px, for a column the table has no room for beside the whole action
     * label at 1000px either.
     */
    tablet?: boolean | 'wide';
  };
  /** The longest value a column can hold and still be a column of short values: a word, a badge, a number, a time. */
  const shortest = 28;
  const isShort = (column: Column, all: Record<string, unknown>[]) =>
    column.width === undefined &&
    !column.prose &&
    !column.controls &&
    all.every((row) => {
      const value = row[column.key];
      return (
        value === undefined ||
        value === null ||
        (['string', 'number', 'boolean'].includes(typeof value) &&
          String(value).length <= shortest)
      );
    });
  const optionalOf = (column: Column) =>
    column.optional === 'narrow' ? 'narrow' : column.optional ? '' : undefined;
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
    cell?: Snippet<
      [{ row: Record<string, unknown>; key: string; value: unknown }]
    >;
    /** The row a link named: it is marked and scrolled into view when the page opens. */
    linkedId?: string;
    /** The row whose plan is under review. Only that row is marked, as Table's current row; the review opens beside the list. */
    reviewId?: string | null;
  } = $props();

  // A column of short values takes its content's width, and the columns that hold prose share what
  // is left, so a word never wraps while another column has room to spare.
  const shortColumns = $derived(
    new Set(
      columns.filter((column) => isShort(column, rows)).map((c) => c.key),
    ),
  );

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
  <Table
    {caption}
    fit
    stackBelow={reviewId ? '400px' : '640px'}
    data-reviewing-table={reviewId ? '' : undefined}
  >
    <Table.Header>
      <Table.Row>
        {#each columns as column (column.key)}<Table.HeaderCell
            data-optional={optionalOf(column)}
            data-short={shortColumns.has(column.key) ? '' : undefined}
            data-tablet={column.tablet === 'wide'
              ? 'wide'
              : column.tablet
                ? ''
                : undefined}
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
              data-optional={optionalOf(column)}
              data-short={shortColumns.has(column.key) ? '' : undefined}
              data-identifier={column.rowHeader &&
              (column.monospace || column.identifier)
                ? ''
                : undefined}
              data-first-paint-label={column.rowHeader
                ? undefined
                : column.label}
              data-tablet={column.tablet === 'wide'
                ? 'wide'
                : column.tablet
                  ? ''
                  : undefined}
            >
              {#if cell && column.custom}{@render cell({
                  row,
                  key: column.key,
                  value: row[column.key],
                })}{:else if row[`${column.key}Href`]}<Link
                  href={String(row[`${column.key}Href`])}
                  onclick={() => onLinkClick?.(row, column.key)}
                >
                  {#if column.monospace}<code class="value">
                      {String(row[column.key] ?? '')}
                    </code>{:else}{String(row[column.key] ?? '')}{/if}
                </Link>{:else if column.monospace}<code class="value">
                  {String(row[column.key] ?? '')}
                </code>{:else}{String(row[column.key] ?? '')}{/if}
            </Table.Cell>
          {/each}
        {/snippet}
        {#if reviewId && String(row.id) === reviewId}
          <Table.Row current data-reviewing="">{@render cells()}</Table.Row>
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
  /* The row a link named reads as selected, the way a selected row does elsewhere in Cinder. The
     fill is on the row, not its cells: on a phone each cell is its own block, and filling them
     leaves unpainted gaps between them. */
  .fit :global(tr[data-linked]) {
    background: var(--cinder-selected-background);
  }
  /* The row under review is Table's current row, with a stronger tint than Cinder's 8%, which is
     too faint beside an open review. It marks the row only: no region around it is tinted, and no
     stripe is drawn, because the table's surface is rounded. */
  .fit :global(.cinder-table .cinder-table__row[data-reviewing]),
  .fit :global(.cinder-table .cinder-table__row[data-reviewing]:hover) {
    background: color-mix(
      in oklch,
      var(--cinder-accent-solid),
      transparent 82%
    );
  }

  /* A stacked card's title is its row header, and Cinder draws it with no label. When the title is
     an identifier (a monospace row header) it says what kind it is, in the column's own header
     text above it. Generated content, so it sits outside the title's two-line clamp and out of the
     text the tooltip carries. */
  .fit
    :global(
      .cinder-table[data-cinder-stack-card]
        .cinder-table__body
        .cinder-table__cell[data-cinder-stack-title][data-identifier]::before
    ) {
    content: attr(data-cinder-stack-label);
    display: block;
    color: var(--cinder-text-muted);
    font-family: var(--cinder-font-sans);
    font-size: var(--cinder-text-sm);
    font-weight: var(--cinder-font-normal);
  }

  /* On a phone the rows are flat lines between hairlines, and the application's one override
     (`cinder-overrides.css`) takes their text to the heading's edge. A marked row has a surface, so
     it keeps a step of padding. */
  .fit
    :global(
      .cinder-table[data-cinder-stack-card]
        .cinder-table__body
        .cinder-table__row:is([data-linked], [data-reviewing])
    ) {
    padding-inline: var(--cinder-space-3);
  }
  /* Where the table is a table, its columns are laid out by their content: Cinder's `fit` Table is
     a fixed layout, which splits the width into equal thirds, so a one-word column held a third of
     the row and the prose column beside it wrapped. A column of short values (`data-short`) takes
     its content's width and never wraps; the columns of prose share the rest. A column that passes a
     `width` keeps it. This awaits a column sizing option in Cinder; see
     documentation/temporal-ui/cinder-changes.md. */
  @media (min-width: 640px) {
    .fit :global(.cinder-table[data-cinder-fit]:not([data-cinder-stack-card])) {
      table-layout: auto;
    }
    .fit :global(.cinder-table:not([data-cinder-stack-card]) [data-short]) {
      white-space: nowrap;
    }
    .fit
      :global(.cinder-table:not([data-cinder-stack-card]) thead [data-short]) {
      inline-size: 1%;
    }
  }
  /* A column width applies where the table is a table; below that the rows stack and need none. */
  @media (min-width: 900px) {
    .fit :global(thead th[style*='--column-width']) {
      inline-size: var(--column-width);
    }
    /* While a review is open beside the list the table keeps its columns and drops the optional
       ones, so it is still a table at 1000px. */
    .fit :global(.cinder-table[data-reviewing-table] [data-optional='']) {
      display: none;
    }
  }
  @media (min-width: 900px) and (max-width: 1099px) {
    .fit :global(.cinder-table[data-reviewing-table] [data-optional='narrow']) {
      display: none;
    }
  }
  /* Between the stacking width and the width a review sits beside the list, the table is still a
     table but has no room for every column beside a row's whole action label, so it drops the
     columns marked `tablet`, with or without a review open. A table that has stacked keeps every
     field. */
  @media (min-width: 640px) and (max-width: 899px) {
    .fit :global(.cinder-table:not([data-cinder-stack-card]) [data-tablet]) {
      display: none;
    }
  }
  @media (min-width: 900px) and (max-width: 1099px) {
    .fit
      :global(
        .cinder-table:not([data-cinder-stack-card]) [data-tablet='wide']
      ) {
      display: none;
    }
  }
  /* A row's action shows its whole label: the column widens to the button instead of clipping it. */
  .fit :global(.cinder-table td .cinder-button) {
    min-inline-size: max-content;
  }
  /* The last column keeps its button clear of the table's edge. */
  .fit
    :global(
      .cinder-table:not([data-cinder-stack-card]) td:last-child .cinder-button
    ) {
    margin-inline-end: var(--cinder-space-2);
  }
  /* An identifier in a row header is regular weight, as in the prototype: the monospace face already
     sets it apart, and a bold one would make three tables read as three treatments. */
  .fit :global(.cinder-table th[scope='row']),
  .fit :global(.cinder-table th[scope='row'] a) {
    font-weight: 400;
  }
  /* Cinder stacks a table into rows in script, so the server's HTML of a table whose rows the
     server renders is the wide table, clipped by its card on a phone until the app runs. Until
     then, below the stacking width, the rows are laid out the way Cinder's stacked rows are: the
     server first on a line, then each field with its column's label (copied here as
     `data-first-paint-label`, since Cinder copies it in script) beside the value. See
     documentation/temporal-ui/cinder-changes.md. */
  @media (max-width: 639px) {
    :global(html:not([data-temporal-ui-hydrated]))
      .fit
      :global(.cinder-table-scroll) {
      border: 0;
      border-radius: 0;
      background: transparent;
      overflow: visible;
    }
    :global(html:not([data-temporal-ui-hydrated])) .fit :global(.cinder-table),
    :global(html:not([data-temporal-ui-hydrated]))
      .fit
      :global(.cinder-table__body) {
      display: block;
      background: transparent;
    }
    :global(html:not([data-temporal-ui-hydrated])) .fit :global(thead) {
      display: none;
    }
    :global(html:not([data-temporal-ui-hydrated]))
      .fit
      :global(.cinder-table__body .cinder-table__row) {
      display: grid;
      row-gap: var(--cinder-space-1);
      padding-block: var(--cinder-space-3);
      padding-inline: 0 var(--cinder-space-2);
    }
    :global(html:not([data-temporal-ui-hydrated]))
      .fit
      :global(.cinder-table__body .cinder-table__cell) {
      display: flex;
      column-gap: var(--cinder-space-3);
      padding: 0;
      border: 0;
      font-size: var(--cinder-text-sm);
      text-align: start;
    }
    :global(html:not([data-temporal-ui-hydrated]))
      .fit
      :global(
        .cinder-table__body .cinder-table__cell[data-first-paint-label]::before
      ) {
      content: attr(data-first-paint-label);
      flex: 0 0 6.5rem;
      color: var(--cinder-text-muted);
    }
  }
  /* A stacked list has no surface, so its first row's own top padding (12px) is only a gap: it put
     the first row 12px further under the heading or callout above it than a wide table's first line
     sits (about 40px against 24px at 390). The table's wrapper is pulled up by that padding, so the
     row keeps the padding (and the reach of its touch target) and its text lands on the same step.
     The wrapper's box, and the step the page lays out around it, are unchanged. Cinder's stacked
     mode owns the inset; see documentation/temporal-ui/cinder-changes.md. */
  .fit :global(.cinder-table-scroll:has(> .cinder-table[data-cinder-stacked])) {
    margin-block-start: calc(-1 * var(--cinder-space-3));
  }
  @media (max-width: 639px) {
    :global(html:not([data-temporal-ui-hydrated]))
      .fit
      :global(.cinder-table-scroll) {
      margin-block-start: calc(-1 * var(--cinder-space-3));
    }
  }
  .value {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
  /* While a review is open an identifier stays whole where the table is a table. */
  .fit
    :global(
      .cinder-table[data-reviewing-table]:not([data-cinder-stack-card]) .value
    ) {
    white-space: nowrap;
  }
</style>

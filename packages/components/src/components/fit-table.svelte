<script lang="ts">
  // Read-only rows in Cinder's `fit` Table, which wraps long values and stacks into a list of rows
  // on a narrow container instead of scrolling sideways. The container widths it stacks below are in
  // rem (40rem, and 25rem beside an open review: 640px and 400px at 100% text), so enlarged text,
  // which widens every column's content, stacks the table instead of pushing it past the screen.
  // A row may carry `<key>Href` to make that cell a link. A review opens in a drawer beside the
  // list (`PlanReview`), never inside the table: the row it belongs to is marked as the current row
  // and nothing else is tinted. While a review is open the table keeps its columns and drops the
  // ones marked `optional`, so it stays a table at 1000px instead of stacking. Between 640px and
  // 900px of screen it drops the `tablet` columns even when no review is open, so a row's action is
  // never clipped by the table's edge.
  import type { Snippet } from 'svelte';
  import { Link, Table, VisuallyHidden } from '@lostgradient/cinder';

  type Column = {
    key: string;
    label: string;
    /**
     * The column has a header for assistive technology and none on screen, such as a column that
     * holds one quiet action on each row (the prototype's `hiddenLabel`).
     */
    hiddenLabel?: boolean;
    /**
     * How the column takes its width where the table is a table, passed to Cinder's
     * `Table.HeaderCell sizing`. `'content'` is for a column of short values (a status word, a
     * badge, an identifier, a count, a button): as wide as its widest value, and it never wraps.
     * `'fill'` is for prose: it takes the width the content columns leave and wraps.
     */
    sizing?: 'content' | 'fill';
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
    /**
     * The `cell` snippet stands this row header's lines in bands of their own (`WorkerTitle` does),
     * so a stacked card adds no band room around the title: it would be added twice.
     */
    selfBanded?: boolean;
  };
  const optionalOf = (column: Column) =>
    column.optional === 'narrow' ? 'narrow' : column.optional ? '' : undefined;
  let {
    caption,
    columns,
    rows,
    onLinkClick,
    cell,
    linkedId,
    scrollToLinked = true,
    reviewId,
    bands = true,
  }: {
    caption: string;
    columns: Column[];
    rows: Record<string, unknown>[];
    onLinkClick?: (row: Record<string, unknown>, key: string) => void;
    cell?: Snippet<
      [{ row: Record<string, unknown>; key: string; value: unknown }]
    >;
    /** The row a link named: it is marked and, unless `scrollToLinked` is off, scrolled into view. */
    linkedId?: string;
    /**
     * `false` marks the linked row without scrolling to it, for a page that draws the row's detail
     * above the table: scrolling to the row would take the page past what the link asked for.
     */
    scrollToLinked?: boolean;
    /** The row whose plan is under review. Only that row is marked, as Table's current row; the review opens beside the list. */
    reviewId?: string | null;
    /**
     * A stacked card's fields each stand in a band of one height (`--fit-field-band`), so a field
     * with a link and a field of text sit the same distance apart (owner, 2026-11-30, for every
     * card). The table stands the title and each field in a band of that height (a column of
     * controls keeps Cinder's own line); a finger-tall link gives back what it reaches past it. On
     * by default; `false` keeps Cinder's own spacing.
     */
    bands?: boolean;
  } = $props();

  let root = $state<HTMLElement>();
  $effect(() => {
    if (linkedId === undefined || !scrollToLinked) return;
    const frame = requestAnimationFrame(() =>
      root
        ?.querySelector('tr[data-linked]')
        ?.scrollIntoView({ block: 'center' }),
    );
    return () => cancelAnimationFrame(frame);
  });
</script>

{#snippet value(row: Record<string, unknown>, column: Column)}
  {#if cell && column.custom}{@render cell({
      row,
      key: column.key,
      value: row[column.key],
    })}{:else if row[`${column.key}Href`]}
    <span class="cell-link" class:row-header-link={column.rowHeader}>
      <Link
        href={String(row[`${column.key}Href`])}
        onclick={() => onLinkClick?.(row, column.key)}
      >
        {#if column.monospace}<code class="value">
            {String(row[column.key] ?? '')}
          </code>{:else}{String(row[column.key] ?? '')}{/if}
      </Link>
    </span>
  {:else if column.monospace}<code class="value">
      {String(row[column.key] ?? '')}
    </code>{:else}{String(row[column.key] ?? '')}{/if}
{/snippet}

<div
  class="fit"
  data-bands={bands ? '' : undefined}
  data-reviewing={reviewId ? '' : undefined}
  bind:this={root}
>
  <Table
    {caption}
    fit
    stackBelow={reviewId ? '25rem' : '40rem'}
    data-reviewing-table={reviewId ? '' : undefined}
  >
    <Table.Header>
      <Table.Row>
        {#each columns as column (column.key)}<Table.HeaderCell
            data-optional={optionalOf(column)}
            label={column.label}
            sizing={column.sizing}
            data-tablet={column.tablet === 'wide'
              ? 'wide'
              : column.tablet
                ? ''
                : undefined}
          >
            {#if column.hiddenLabel}<VisuallyHidden>
                {column.label}
              </VisuallyHidden>{:else}{column.label}{/if}
          </Table.HeaderCell>{/each}
      </Table.Row>
    </Table.Header>
    <Table.Body>
      {#each rows as row, index (String(row.id ?? index))}
        {@const reviewing = !!reviewId && String(row.id) === reviewId}
        {@const linked =
          !reviewing && linkedId !== undefined && String(row.id) === linkedId}
        <Table.Row
          current={reviewing || linked}
          data-reviewing={reviewing ? '' : undefined}
          data-linked={linked ? '' : undefined}
        >
          {#each columns as column (column.key)}
            <Table.Cell
              as={column.rowHeader ? 'th' : 'td'}
              controls={column.controls ?? false}
              data-optional={optionalOf(column)}
              data-identifier={column.rowHeader &&
              (column.monospace || column.identifier)
                ? ''
                : undefined}
              data-tablet={column.tablet === 'wide'
                ? 'wide'
                : column.tablet
                  ? ''
                  : undefined}
            >
              {#if bands && column.rowHeader}<span
                  class="title-band"
                  data-self-banded={column.selfBanded ? '' : undefined}
                >
                  {@render value(row, column)}
                </span>{:else if bands && !column.controls}<span class="field">
                  <span class="field-value">{@render value(row, column)}</span>
                </span>{:else}{@render value(row, column)}{/if}
            </Table.Cell>
          {/each}
        </Table.Row>
      {/each}
    </Table.Body>
  </Table>
</div>

<style>
  /* A field's band: 28px under a mouse, so a card's fields stand 32px apart with Cinder's 4px between
     them, and 42px under a finger, so they stand 46px apart. Two finger-tall (44px) links in
     neighbouring fields then keep a pixel of room each side instead of meeting edge to edge, where
     the touch check, and a finger on the seam, can land on the wrong one (the workflow chain's run
     links measured 43px of reach at a 44px pitch; owner's choice, 2026-11-30). */
  .fit[data-bands] {
    --fit-field-band: 28px;
  }
  @media (pointer: coarse) {
    .fit[data-bands] {
      --fit-field-band: 42px;
    }
  }
  /* A field is its value as it is in a table; in a stacked card it is a band, its value centred in
     it, so every field of a card sits the same distance under the last, a link's or a line of
     text's. The card form follows the table's own container, as Cinder stacks by it: 40rem, or
     25rem beside an open review (640px and 400px at 100% text, wider as text grows). */
  .field,
  .field-value,
  .title-band,
  .cell-link {
    display: contents;
  }
  /* The table caps its row titles with a clipping box. Leave room around links within it. */
  @container cinder-table (min-width: 40rem) {
    .row-header-link {
      display: inline-block;
      max-inline-size: 100%;
      padding: var(--cinder-ring-width);
    }
  }
  @container cinder-table not (min-width: 40rem) {
    .fit[data-bands]:not([data-reviewing]) .field {
      display: flex;
      align-items: center;
      min-block-size: var(--fit-field-band);
      min-inline-size: 0;
    }
    .fit[data-bands]:not([data-reviewing]) .field-value {
      display: block;
      min-inline-size: 0;
    }
    /* The title is a field too: its first line centred in a band, with the same room under a
       wrapped one, so it stands as far above the next field as any field does, whatever stands
       beside it in the card's first row. */
    .fit[data-bands]:not([data-reviewing]) .title-band {
      display: flex;
      align-items: flex-start;
      padding-block: calc((var(--fit-field-band) - 1lh) / 2);
      min-inline-size: 0;
    }
    /* A title that bands its own lines takes no room of its own around them. */
    .fit[data-bands]:not([data-reviewing]) .title-band[data-self-banded] {
      padding-block: 0;
    }
  }
  @container cinder-table not (min-width: 25rem) {
    .fit[data-bands] .field {
      display: flex;
      align-items: center;
      min-block-size: var(--fit-field-band);
      min-inline-size: 0;
    }
    .fit[data-bands] .field-value {
      display: block;
      min-inline-size: 0;
    }
    .fit[data-bands] .title-band {
      display: flex;
      align-items: flex-start;
      padding-block: calc((var(--fit-field-band) - 1lh) / 2);
      min-inline-size: 0;
    }
    .fit[data-bands] .title-band[data-self-banded] {
      padding-block: 0;
    }
  }

  /* A stacked card's title is its row header, and Cinder draws it with no label. When the title is
     an identifier (a monospace row header) it says what kind it is, in the column's own header
     text, beside it in the card's label column like every other field's label (owner, 2026-11-30:
     a label over its value broke the card's rhythm). It floats, so the title, which Cinder clamps
     in a box of its own, sits beside it. Generated content, so it sits outside the title's
     two-line clamp and out of the text the tooltip carries. The card form is chosen by the table's own container (40rem, and
     25rem beside an open review), the same query Cinder stacks by, so the label is in the first
     paint and the card does not grow when the app runs; the `data-cinder-stack-card` hook is only
     set once the app has. */
  @container cinder-table not (min-width: 40rem) {
    .fit
      :global(
        .cinder-table:not([data-reviewing-table])
          .cinder-table__body
          .cinder-table__cell[data-cinder-stack-title][data-identifier]::before
      ) {
      content: attr(data-cinder-stack-label);
      display: block;
      float: var(--fit-title-label-float, inline-start);
      inline-size: var(
        --fit-title-label-width,
        var(--_cinder-table-stack-label-size, 6.5rem)
      );
      margin-inline-end: var(--fit-title-label-gap, var(--cinder-space-3));
      /* In a banded card the label's line is the band, so it stands beside its value's first line,
         wrapped or not. The pixel puts its smaller sans text on the baseline of the monospace value;
         without bands there is no band and no pixel. */
      line-height: var(--fit-field-band, inherit);
      padding-block-start: min(1px, var(--fit-field-band, 0px));
      color: var(--cinder-text-muted);
      font-family: var(--cinder-font-sans);
      font-size: var(--cinder-text-sm);
      font-weight: var(--cinder-font-normal);
    }
  }
  @container cinder-table not (min-width: 25rem) {
    .fit
      :global(
        .cinder-table[data-reviewing-table]
          .cinder-table__body
          .cinder-table__cell[data-cinder-stack-title][data-identifier]::before
      ) {
      content: attr(data-cinder-stack-label);
      display: block;
      float: var(--fit-title-label-float, inline-start);
      inline-size: var(
        --fit-title-label-width,
        var(--_cinder-table-stack-label-size, 6.5rem)
      );
      margin-inline-end: var(--fit-title-label-gap, var(--cinder-space-3));
      /* In a banded card the label's line is the band, so it stands beside its value's first line,
         wrapped or not. The pixel puts its smaller sans text on the baseline of the monospace value;
         without bands there is no band and no pixel. */
      line-height: var(--fit-field-band, inherit);
      padding-block-start: min(1px, var(--fit-field-band, 0px));
      color: var(--cinder-text-muted);
      font-family: var(--cinder-font-sans);
      font-size: var(--cinder-text-sm);
      font-weight: var(--cinder-font-normal);
    }
  }

  /* When enlarged text makes the stacked card too narrow for two columns, give each label and
     value the full field width. A status badge or action retains enough room for its text. Two
     columns need a label (6.5rem), the gap and a row's whole action label beside it ("Review
     delete" is about 7rem, "Review removal" a little more): 14.6rem measured at 320px, where 9rem
     left the button 10 to 56px past the card from 125% to 175% text. */
  @container cinder-table (width < 15.5rem) {
    .fit
      :global(
        .cinder-table__cell:is(
          [data-cinder-stack-title][data-identifier],
          td[data-cinder-stack-label]:not([data-cinder-controls])
        )
      ) {
      --_cinder-table-stack-label-size: auto;
      --fit-title-label-float: none;
      --fit-title-label-width: auto;
      --fit-title-label-gap: 0px;
      flex-direction: column;
      align-items: flex-start;
      row-gap: var(--cinder-space-1);
    }
  }

  /* The row under review is Table's current row, with a stronger tint than Cinder's 8%, which is
     too faint beside an open review. It marks the row only: no region around it is tinted, and no
     stripe is drawn, because the table's surface is rounded. A stacked row keeps Cinder's own tint,
     which it draws past the row's start so the text never touches the tint's edge. */
  .fit
    :global(
      .cinder-table:not([data-cinder-stack-card])
        .cinder-table__row[data-reviewing]
    ),
  .fit
    :global(
      .cinder-table:not([data-cinder-stack-card])
        .cinder-table__row[data-reviewing]:hover
    ) {
    background: color-mix(
      in oklch,
      var(--cinder-accent-solid),
      transparent 82%
    );
  }

  /* While a review is open beside the list the table keeps its columns and drops the optional
     ones, so it is still a table at 1000px. */
  @media (min-width: 900px) {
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
     field. These ranges are the screen's and stay in px, as the shell's 900px is: a media query's
     rem is the browser's default text size, not the page's, and at enlarged text the table in this
     range is already stacked (its container is under 40rem), so the rule does not apply. */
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
  .fit :global(.cinder-table :is(th[scope='row'], th[scope='row'] a)) {
    font-weight: 400;
  }
  /* A stacked list has no surface, so its first row's own top padding (12px) is only a gap: it put
     the first row 12px further under the heading or callout above it than a wide table's first line
     sits (about 40px against 24px at 390). The table's wrapper is pulled up by that padding, so the
     row keeps the padding (and the reach of its touch target) and its text lands on the same step.
     The wrapper's box, and the step the page lays out around it, are unchanged. The table is
     stacked where its own container is narrower than its stacking width (Cinder chooses the form by
     the same container query, so the server's HTML is already stacked on a phone and nothing moves
     when the app runs): 40rem, and 25rem beside an open review. Cinder's stacked mode owns the
     inset; see documentation/temporal-ui/cinder-changes.md. */
  @container cinder-table not (min-width: 40rem) {
    .fit
      :global(
        .cinder-table-scroll:has(> .cinder-table:not([data-reviewing-table]))
      ) {
      margin-block-start: calc(-1 * var(--cinder-space-3));
    }
  }
  @container cinder-table not (min-width: 25rem) {
    .fit
      :global(.cinder-table-scroll:has(> .cinder-table[data-reviewing-table])) {
      margin-block-start: calc(-1 * var(--cinder-space-3));
    }
  }
  .value {
    font-family: var(--cinder-font-mono);
    font-size: 0.95em;
    overflow-wrap: anywhere;
  }
  /* While a review is open an identifier stays whole where the table is a table, except in a `fill`
     column: that column takes the width the others leave, so a long name held on one line would
     widen the table past its box and push its last columns out of sight beside the review. */
  .fit
    :global(
      .cinder-table[data-reviewing-table]:not([data-cinder-stack-card])
        .value:not([data-cinder-sizing='fill'] .value)
    ) {
    white-space: nowrap;
  }
</style>

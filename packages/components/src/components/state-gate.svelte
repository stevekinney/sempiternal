<script lang="ts">
  // The one place a collection decides between its three states, so every list reads alike.
  //   loading: placeholders in the shape of what is coming, from Cinder's Skeleton, with the real
  //            column labels, so the page reserves the room the rows will take;
  //   empty:   Cinder's EmptyState under the page header, in the content column, with its own
  //            action and none of the page's filters or counts;
  //   loaded:  the page's own content.
  // The page decides the state from its own request; the gate only draws it.
  //
  // The `table` shape takes four optional hints so the placeholder holds the room the loaded table
  // will take (the real-loading-states rule: nothing below it moves when the rows arrive):
  //   selectable: the loaded table has a selection column, and stacked rows a select-all row;
  //   align:      how each column aligns (`end` for a duration);
  //   widths:     the share of the width each column usually takes;
  //   footer:     the loaded table has a pager line, so the placeholder keeps its room.
  // Each is left out by a table that has none of that, and then the placeholder is unchanged.
  import type { Snippet } from 'svelte';
  import type { HTMLAttributes } from 'svelte/elements';
  import '../page-layout.css';
  import { lengthOf, type TableFit } from '../lib/table-fit.js';
  import {
    EmptyState,
    Skeleton,
    Table,
    VisuallyHidden,
  } from '@lostgradient/cinder';

  /** A height in pixels for the wide table and for the stacked phone row. */
  type Pair = [number, number];
  /** A row's height may also say how tall the stacked card is on a touch screen, where its links take room. */
  type RowHeights = Pair | [number, number, number];
  type Shape =
    | {
        kind: 'table';
        labels: string[];
        /** How many rows the table will have, when the page knows; otherwise a typical count. */
        rows: number;
        /** One loaded row's height, measured from the real rows, wide and stacked. */
        row?: RowHeights;
        /**
         * `row` is a row that holds its 1px hairline, and the loaded last row has none (Executions'
         * rows are measured that way), so the placeholder's last stacked row is 1px shorter.
         */
        lastRowHasNoRule?: boolean;
        /** The loaded table has a selection column, and stacked rows a select-all row above them, unless `selectAllRow` is false. */
        selectable?: boolean;
        /** False when the loaded stacked rows draw no select-all row of their own (the page selects all elsewhere), so the placeholder reserves none. */
        selectAllRow?: boolean;
        /** How each column aligns, as the loaded column does (a duration sits at the end). */
        align?: ('start' | 'end')[];
        /**
         * How each column is sized, as the loaded table's columns are (`FitTable`'s `sizing`): a table whose columns say
         * so lays them out by their content, and the placeholder does the same, so no header label moves sideways
         * when the rows arrive, at any width. A column left `undefined` is one the loaded table leaves without sizing.
         */
        sizings?: ('content' | 'fill' | undefined)[];
        /**
         * The width of each column's widest loaded content, in pixels, which the placeholder's bar takes where
         * `sizings` is given: a content-sized column is as wide as its content, and the columns that fill share what
         * is left in proportion to theirs.
         */
        contentWidths?: (number | undefined)[];
        /** The share of the width each column usually takes, as the loaded table settles it. */
        widths?: string[];
        /** The loaded table has a pager line under it, which the placeholder keeps the room for. */
        footer?: boolean;
        /**
         * Labels of the columns the loaded table drops from 700px to 899px, where it is still a table (`tablet` in `FitTable`).
         * The placeholder draws every label, as the loaded table does at other widths, and drops
         * these in the same range, so no header label moves when the rows arrive.
         */
        tabletLabels?: string[];
        /** The share of the width each remaining column takes while those are dropped, in the order of `labels` without them. */
        tabletWidths?: string[];
        /**
         * The loaded table has a note under it, a section step below (a caption), which the
         * placeholder keeps the room for: the note's height wide and stacked, in pixels.
         */
        note?: Pair;
        /**
         * Where the loaded rows wrap differently as their column narrows, which changes their height, at the widths of
         * the container (not the screen's): the placeholder follows at the same widths. `stackedRoomy` is a stacked
         * card's height from 458px of column, where its lines stop wrapping (`touch` is its height under a touch, and
         * `touchWide` its height under a touch from 607px). Left out by a table that has no such band, and then the
         * placeholder is unchanged.
         */
        bands?: {
          stackedRoomy?: {
            row: number;
            touch?: number;
            touchWide?: { row: number; note?: number };
          };
        };
        /**
         * Where the loaded table puts its columns and rows from 640px of container (see `TableFit`). The
         * placeholder lays its columns out by those widths, with a bar that fills its cell instead of a bar
         * of its own width, so it holds the loaded table at every width and never runs wider than its
         * column. `tablet` is the same for the table while it drops its `tabletLabels`.
         */
        fit?: TableFit & { tablet?: TableFit };
        /** The loaded table drops its `tabletLabels` up to 1099px of screen (`FitTable`'s `tablet: 'wide'`), not 899px. */
        tabletWide?: boolean;
        /** How tall each column's loaded cell is in a stacked row, in pixels, where a cell is more than one line. */
        cellHeights?: (number | undefined)[];
        /** The same under a touch, where a link in a cell is a finger tall. A column left out keeps its `cellHeights`. */
        touchCellHeights?: (number | undefined)[];
      }
    | { kind: 'grouped'; rows: number; leading?: boolean; trailing?: boolean }
    | {
        kind: 'blocks';
        /** Whether the blocks sit a page gap apart, as separate sections do. */
        spaced?: boolean;
        blocks: {
          height: Pair;
          lines: number;
          /** The block starts a section, so it sits a section step under the block above, as the loaded page's does. */
          before?: 'section';
          /**
           * `headline` is a status word over the one big value. `section` is a heading bar over a pair of side-by-side cards (they stack when narrow, as
           * the page's own pair does) or, with `cards: 1`, over `lines` bars that share the block's height. `spotlight` is a short
           * status bar over a tall value bar, and a caveat bar under them when `lines` is 3 or more,
           * the way the page's own spotlight is drawn.
           */
          as?:
            'lines' | 'card' | 'grouped' | 'headline' | 'section' | 'spotlight';
          /** A `grouped` block whose list opens with a heading line, so the card sits where it will. */
          header?: boolean;
          /** For `section`: how many cards sit under the heading bar. */
          cards?: 1 | 2;
          /** For `card`: the card's surface takes the block's whole height, so no hole is left under it. */
          fill?: boolean;
        }[];
      };
  type TableShape = Extract<Shape, { kind: 'table' }>;
  type Empty = {
    title: string;
    description: string;
    kind?: 'first-use' | 'filtered' | 'done' | 'blocked' | 'not-found';
    /** For a `filtered` state: the one action, which puts the filters back. */
    onClearFilters?: () => void;
    icon?: Snippet;
    actions?: {
      label: string;
      href?: string;
      onclick?: () => void;
      /** The first action is primary by default; a state that is done, not blocked, asks for less. */
      variant?: 'primary' | 'secondary';
    }[];
  };

  let {
    state,
    noun,
    shape,
    placeholder,
    empty,
    children,
    ...rest
  }: Omit<
    HTMLAttributes<HTMLDivElement>,
    'class' | 'children' | 'placeholder'
  > & {
    state: 'loading' | 'empty' | 'loaded';
    /** What is loading, such as `namespaces`: it names the loading region for assistive technology. */
    noun: string;
    shape?: Shape;
    /**
     * A placeholder the page draws itself, for a shape the three above cannot hold, such as a group
     * of choices. It stands in for `shape` while loading, inside the same named loading region.
     */
    placeholder?: Snippet;
    /** What an empty collection says. Left out by a gate that only ever loads or shows content. */
    empty?: Empty;
    children?: Snippet;
  } = $props();

  const widths = ['70%', '45%', '55%', '35%', '60%', '40%'];
</script>

{#snippet placeholderTable(
  table: TableShape,
  shown: string[],
  columnWidths: string[] | undefined,
  fit: TableFit | undefined,
)}
  <Table
    caption={`Loading ${noun}`}
    fit
    stackBelow="640px"
    style={fit ? 'table-layout: fixed' : undefined}
  >
    {#if fit}
      <colgroup>
        {#each fit.columns as knots, column (column)}
          <col
            class="fitted-column"
            style={knots === undefined
              ? undefined
              : `--w-fit: ${lengthOf(knots)}`}
          />
        {/each}
      </colgroup>
    {:else if columnWidths}
      <colgroup>
        {#if table.selectable}<col class="selection-column" />{/if}
        {#each columnWidths as width, column (column)}
          <col class="sized" style={`--w: ${width}`} />
        {/each}
      </colgroup>
    {/if}
    <Table.Header>
      <Table.Row>
        {#if table.selectable}
          <th
            scope="col"
            class="cinder-table__header-cell cinder-table__header-cell--selection"
          >
            <span class="mark">
              <Skeleton height="1rem" width="1rem" />
            </span>
          </th>
        {/if}
        {#each table.labels as label, column (label)}
          {#if shown.includes(label)}
            <Table.HeaderCell
              {label}
              sizing={table.sizings?.[column]}
              align={table.align?.[column] === 'end' ? 'right' : 'left'}
            >
              {label}
            </Table.HeaderCell>
          {/if}
        {/each}
      </Table.Row>
    </Table.Header>
    <Table.Body>
      {#each { length: table.rows } as _, row (row)}
        <!-- The loaded last row has no hairline under it, which is the 1px its measured height holds. -->
        <Table.Row
          style={[
            table.lastRowHasNoRule && row === table.rows - 1
              ? '--rule: 1px'
              : undefined,
            fit?.rows?.[row] === undefined
              ? undefined
              : `--row-fit: ${lengthOf(fit.rows[row]!)}`,
          ]
            .filter(Boolean)
            .join(';') || undefined}
        >
          {#if table.selectable}
            <td class="cinder-table__cell cinder-table__cell--selection">
              <span class="mark">
                <Skeleton height="1rem" width="1rem" />
              </span>
            </td>
          {/if}
          {#each table.labels as label, column (label)}
            {#if shown.includes(label)}
              <Table.Cell
                as={column === 0 ? 'th' : 'td'}
                align={table.align?.[column] === 'end' ? 'right' : 'left'}
              >
                <span
                  class="cell"
                  class:end={table.align?.[column] === 'end'}
                  style={[
                    table.cellHeights?.[column] === undefined
                      ? undefined
                      : `--cell: ${table.cellHeights[column]}px`,
                    table.touchCellHeights?.[column] === undefined
                      ? undefined
                      : `--cell-touch: ${table.touchCellHeights[column]}px`,
                  ]
                    .filter(Boolean)
                    .join(';') || undefined}
                >
                  {#if table.contentWidths?.[column] === undefined}
                    <Skeleton
                      height="1rem"
                      width={widths[(row + column) % widths.length]}
                    />
                  {:else}
                    <!-- A bar of the content's own width gives the column the width its content will. -->
                    <span
                      class="bar-of-content"
                      class:fills={fit !== undefined}
                      style={`--bar: ${table.contentWidths[column]}px`}
                    >
                      <Skeleton height="1rem" width="100%" />
                    </span>
                  {/if}
                </span>
              </Table.Cell>
            {/if}
          {/each}
        </Table.Row>
      {/each}
    </Table.Body>
  </Table>
{/snippet}

<div {...rest} class="gate page-layout" data-state-gate={state}>
  {#if state === 'loading'}
    {#if placeholder}
      <div class="custom" role="status" aria-busy="true">
        <VisuallyHidden>Loading {noun}</VisuallyHidden>
        {@render placeholder()}
      </div>
    {:else if shape?.kind === 'table'}
      <div
        class="loading"
        class:columns={shape.widths !== undefined}
        class:flush={!shape.selectable}
        role="status"
        aria-busy="true"
        style={[
          `--row: ${shape.row?.[0] ?? 0}px`,
          `--row-phone: ${shape.row?.[1] ?? 0}px`,
          `--row-phone-touch: ${shape.row?.[2] ?? shape.row?.[1] ?? 0}px`,
          shape.bands?.stackedRoomy === undefined
            ? undefined
            : `--row-roomy: ${shape.bands.stackedRoomy.row}px`,
          shape.bands?.stackedRoomy?.touch === undefined
            ? undefined
            : `--row-roomy-touch: ${shape.bands.stackedRoomy.touch}px`,
          shape.bands?.stackedRoomy?.touchWide === undefined
            ? undefined
            : `--row-roomy-wide-touch: ${shape.bands.stackedRoomy.touchWide.row}px`,
          shape.bands?.stackedRoomy?.touchWide?.note === undefined
            ? undefined
            : `--note-roomy-wide-touch: ${shape.bands.stackedRoomy.touchWide.note}px`,
        ]
          .filter(Boolean)
          .join(';')}
      >
        <VisuallyHidden>Loading {noun}</VisuallyHidden>
        {#if shape.selectable && shape.selectAllRow !== false}
          <div class="select-all-room" aria-hidden="true">
            <Skeleton height="1rem" width="12rem" />
          </div>
        {/if}
        {#if shape.tabletLabels}
          {@const tabletLabels = shape.tabletLabels}
          <div class="at-tablet" class:wide={shape.tabletWide}>
            {@render placeholderTable(
              shape,
              shape.labels.filter((label) => !tabletLabels.includes(label)),
              shape.tabletWidths,
              shape.fit?.tablet,
            )}
          </div>
          <div class="not-tablet" class:wide={shape.tabletWide}>
            {@render placeholderTable(
              shape,
              shape.labels,
              shape.widths,
              shape.fit,
            )}
          </div>
        {:else}
          {@render placeholderTable(
            shape,
            shape.labels,
            shape.widths,
            shape.fit,
          )}
        {/if}
        {#if shape.note}
          <div
            class="note"
            aria-hidden="true"
            style={`--note: ${shape.note[0]}px; --note-phone: ${shape.note[1]}px`}
          >
            <Skeleton height="0.9rem" width="60%" />
          </div>
        {/if}
        {#if shape.footer}
          <div class="footer" aria-hidden="true">
            <Skeleton height="1rem" width="10rem" />
          </div>
        {/if}
      </div>
    {:else if shape?.kind === 'blocks'}
      <div
        class="blocks"
        class:spaced={shape.spaced}
        role="status"
        aria-busy="true"
      >
        <VisuallyHidden>Loading {noun}</VisuallyHidden>
        <Skeleton>
          {#each shape.blocks as block, index (index)}
            <div
              class="block"
              data-before={block.before ??
                (block.as === 'section' ? 'section' : undefined)}
              style={`--block: ${block.height[0]}px; --block-phone: ${block.height[1]}px`}
            >
              {#if block.as === 'headline'}
                <!-- A status word, the one big value and the line under it, as a headline reads. -->
                <div class="headline">
                  <Skeleton height="0.875rem" width="22%" />
                  <Skeleton height="2.25rem" width="50%" />
                  <Skeleton height="0.75rem" width="40%" />
                </div>
              {:else if block.as === 'spotlight'}
                <div class="spotlight">
                  <Skeleton width="25%" height="0.9rem" />
                  <Skeleton width="70%" height="100%" />
                  {#if block.lines > 2}<Skeleton
                      width="45%"
                      height="0.9rem"
                    />{/if}
                </div>
              {:else if block.as === 'section'}
                <div class="section">
                  <Skeleton width="9rem" height="1rem" />
                  {#if block.cards === 1}
                    <div class="rows">
                      {#each { length: block.lines } as _, index (index)}
                        <div class="bar"><Skeleton width="60%" /></div>
                      {/each}
                    </div>
                  {:else}
                    <div class="pair">
                      <Skeleton variant="card" lines={block.lines} />
                      <Skeleton variant="card" lines={block.lines} />
                    </div>
                  {/if}
                </div>
              {:else if block.as === 'grouped'}
                {#if block.header}
                  <!-- The list's own heading line and the gap under it, as the loaded list draws. -->
                  <div class="list-header">
                    <Skeleton height="0.875rem" width="6rem" />
                  </div>
                {/if}
                <Skeleton variant="grouped" rows={block.lines} />
              {:else if block.as === 'card'}
                <div class="card" class:fill={block.fill}>
                  <Skeleton variant="card" lines={block.lines} />
                </div>
              {:else}
                <Skeleton
                  lines={block.lines}
                  width={widths[index % widths.length]}
                />
              {/if}
            </div>
          {/each}
        </Skeleton>
      </div>
    {:else if shape?.kind === 'grouped'}
      <Skeleton
        variant="grouped"
        rows={shape.rows}
        leading={shape.leading}
        trailing={shape.trailing}
        label={`Loading ${noun}`}
      />
    {/if}
  {:else if state === 'empty' && empty !== undefined}
    <EmptyState
      headingLevel={2}
      kind={empty.kind ?? 'first-use'}
      title={empty.title}
      description={empty.description}
      actions={empty.actions}
      onClearFilters={empty.onClearFilters}
      icon={empty.icon}
    />
  {:else}
    {@render children?.()}
  {/if}
</div>

<style>
  /* The same gap as the page's own column, so a gate adds no space of its own. */
  /* The rhythm between what a gate holds (a spotlight over a list, two sections) is the kit's
     `page-layout` rule, so a section inside a gate sits the same step under what is above it as one
     directly in the page does. */
  .gate {
    min-inline-size: 0;
  }
  .gate:empty {
    display: none;
  }
  /* The placeholder table is measured by its own width, not the screen's: the shell's sidebar
     takes room from the column at 900px and wider, so a table is stacked at a screen as wide as 1100px,
     and a media query on the screen would draw the wide row for a stacked table. Cinder stacks the
     table below 640px of its container, and every rule below that depends on the form asks the same
     question of the same width. */
  .loading {
    container: placeholder-table / inline-size;
  }
  /* A placeholder row is as tall as the row it stands for: the table's own row padding is 17px
     above and below the content, so the cell holds the rest. */
  .cell {
    display: flex;
    align-items: center;
    inline-size: 100%;
    flex: 1 1 auto;
    min-block-size: calc(var(--row-fit, var(--row)) - 17px);
  }
  /* A wide row is at least a finger tall on a touch screen, as the loaded table's rows are. */
  @media (pointer: coarse) {
    @container placeholder-table (min-width: 640px) {
      .cell {
        min-block-size: calc(max(var(--row-fit, var(--row)), 44px) - 17px);
      }
    }
  }
  .cell.end {
    justify-content: flex-end;
  }
  /* A column's width is its share (or its pixels, in a band): a custom property, so a band can say another. */
  .sized {
    inline-size: var(--w);
  }
  .bar-of-content {
    display: block;
    inline-size: var(--bar);
    max-inline-size: 100%;
  }
  /* A fitted table's columns are the widths the loaded table measures (`fit`), and its bars fill them. A
     bar of its own width would be the least the column could be, which is wider than the loaded column
     where the container is narrow. */
  .fitted-column {
    inline-size: var(--w-fit, auto);
  }
  @container placeholder-table (min-width: 640px) {
    .bar-of-content.fills {
      inline-size: 100%;
    }
  }
  /* The selection column is as narrow as Cinder makes the loaded one, so the columns after it start
     where the loaded columns do. */
  .loading :global(.cinder-table__cell--selection),
  .loading :global(.cinder-table__header-cell--selection) {
    padding-inline: var(--cinder-space-3);
    padding-block: var(--cinder-space-2);
    vertical-align: middle;
  }
  /* The loaded header row holds the select-all checkbox, which makes it taller than the labels
     alone: 40px, and 52px on a touch screen (the shell's coarse-pointer rule). The placeholder's
     header is as tall, so the first row sits where the loaded first row does. */
  .loading :global(.cinder-table__header-cell--selection) {
    block-size: 40px;
  }
  @media (pointer: coarse) {
    .loading :global(.cinder-table__header-cell--selection) {
      block-size: 52px;
    }
  }
  /* With the columns sized by a share of the width, the selection column holds the room Cinder's
     loaded one takes. The stacked cards have no columns. */
  @container placeholder-table (min-width: 640px) {
    .loading :global(.cinder-table__cell--selection),
    .loading :global(.cinder-table__header-cell--selection) {
      inline-size: 1px;
    }
    .selection-column {
      inline-size: calc(1.125rem + 2 * var(--cinder-space-3));
    }
  }
  /* The size of Cinder's selection checkbox, which the skeleton alone would collapse to nothing. */
  .mark {
    display: flex;
    inline-size: 1.125rem;
    block-size: 1.125rem;
    align-items: center;
  }
  /* The select-all row above the stacked cards and the pager line under the table are only there
     once the rows are, and take the room they will take. */
  .select-all-room {
    display: none;
    padding-block-end: var(--cinder-space-2);
  }
  /* The loaded pager (Cinder's LoadMore) is the next block of the column, a block step under the
     table, and 65px tall with its summary and button on a line 25px from its top. The placeholder
     is the same box at the same place, so the pager does not move when the rows arrive. */
  .note {
    margin-block-start: var(--cinder-space-6);
    block-size: var(--note);
    overflow: hidden;
  }
  .footer {
    display: flex;
    justify-content: center;
    align-items: flex-start;
    box-sizing: border-box;
    margin-block-start: var(--cinder-space-6);
    block-size: 65px;
    padding-block-start: 31px;
  }
  .blocks :global(.cinder-skeleton-group) {
    display: grid;
    gap: 0;
  }
  /* The loaded page's rhythm (the kit's `page-layout` rule): a block step between blocks and a
     section step before a block that starts a section. */
  .blocks.spaced :global(.cinder-skeleton-group) {
    display: grid;
    gap: 0;
  }
  .blocks.spaced .block + .block {
    margin-block-start: var(--cinder-space-6);
  }
  .blocks.spaced .block[data-before='section'] {
    margin-block-start: var(--cinder-space-8);
  }
  /* A grouped list's heading is 19.5px of text and 8.2px under it before its card begins. */
  .list-header {
    block-size: 27.7px;
    box-sizing: border-box;
    padding-block-end: 8.2px;
    display: flex;
    align-items: center;
  }
  .headline {
    display: grid;
    gap: var(--cinder-space-2);
  }
  /* A heading bar over its content, one step apart like a Section's heading and its body. The
     content takes the rest of the block, so the cards stand where the loaded cards will and the
     block holds the height measured from the loaded page. */
  .section {
    display: grid;
    grid-template-rows: auto minmax(0, 1fr);
    gap: var(--cinder-space-3);
    block-size: 100%;
  }
  /* The rows share the block's height equally, so a list that loads into fewer rows than the block
     was measured for leaves no empty hole under the last bar. */
  .rows {
    display: grid;
    grid-auto-rows: minmax(0, 1fr);
    min-block-size: 0;
  }
  .bar {
    display: flex;
    align-items: center;
  }
  .spotlight {
    display: grid;
    grid-template-rows: auto minmax(0, 2rem) auto;
    gap: var(--cinder-space-2);
    align-content: start;
  }
  .pair {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr));
    grid-auto-rows: minmax(0, 1fr);
    gap: var(--cinder-space-4);
    min-block-size: 0;
  }
  .pair > :global(*) {
    block-size: 100%;
    min-block-size: 0;
  }
  .block {
    block-size: var(--block);
    overflow: hidden;
  }
  /* A card measured from a loaded head that is taller than a few bars: its surface runs the block's
     height, so the block is a card, not a short card over an empty hole. */
  .card.fill {
    display: grid;
    block-size: 100%;
  }
  /* The loaded stacked list starts 12px higher than Cinder's own row padding would put it (see
     `fit-table.svelte`), so its placeholder starts there too and nothing moves when the rows arrive.
     The placeholder's table stacks below 640px of its own container, which Cinder's CSS decides in
     the server's HTML too. A table with a selection row above its cards (Executions) keeps
     Cinder's inset. */
  @container cinder-table not (min-width: 640px) {
    .flush :global(.cinder-table-scroll) {
      margin-block-start: calc(-1 * var(--cinder-space-3));
    }
  }
  /* A table that drops its `tablet` columns from 700px to 899px (`fit-table.svelte`; below 700px
     the table is stacked and keeps every column) draws its placeholder twice, with and without
     them, and shows the one the width calls for, so no label moves when the rows arrive. */
  .at-tablet {
    display: none;
  }
  @media (min-width: 640px) and (max-width: 899px) {
    @container placeholder-table (min-width: 640px) {
      .at-tablet {
        display: block;
      }
      .not-tablet {
        display: none;
      }
    }
  }
  /* A table that drops its columns up to 1099px of screen (`tabletWide`) does so from 900px as well: its column is stacked up
     to 949px of screen and a table from there. */
  @media (min-width: 900px) and (max-width: 1099px) {
    @container placeholder-table (min-width: 640px) {
      .at-tablet.wide {
        display: block;
      }
      .not-tablet.wide {
        display: none;
      }
    }
  }
  /* The stacked form: the loaded table is a list of cards where its container is under 640px,
     whatever the screen's width (see the container above). */
  @container placeholder-table not (min-width: 640px) {
    .select-all-room {
      display: block;
    }
    .cell {
      min-block-size: var(--cell, 0);
    }
    .note {
      block-size: var(--note-phone);
    }
    @media (pointer: coarse) {
      .cell {
        min-block-size: var(--cell-touch, var(--cell, 0));
      }
    }
    /* A stacked row is one block; its height is the loaded row's. */
    .loading :global(.cinder-table__body .cinder-table__row) {
      min-block-size: calc(var(--row-phone) - var(--rule, 0px));
      align-content: start;
    }
    @media (pointer: coarse) {
      .loading :global(.cinder-table__body .cinder-table__row) {
        min-block-size: calc(var(--row-phone-touch) - var(--rule, 0px));
      }
    }
  }
  /* The bands (see `bands` above). A stacked card is shorter where its lines stop wrapping, from 458px
     of column; under a touch it is taller again from 607px. The full table's rows and columns have
     two bands where its content holds its width (640px to 774px) and where the room begins to
     widen it (775px to 804px). The tablet table (`.at-tablet`) has none of them. */
  @container placeholder-table (min-width: 458px) and (max-width: 639.98px) {
    .loading :global(.cinder-table__body .cinder-table__row) {
      min-block-size: calc(
        var(--row-roomy, var(--row-phone)) - var(--rule, 0px)
      );
    }
    @media (pointer: coarse) {
      .loading :global(.cinder-table__body .cinder-table__row) {
        min-block-size: calc(
          var(--row-roomy-touch, var(--row-roomy, var(--row-phone-touch))) -
            var(--rule, 0px)
        );
      }
    }
  }
  /* Under a touch the stacked card is also taller from 900px of screen, where the shell's sidebar
     narrows the column below 640px, as it is from 607px of column on a phone. */
  @media (pointer: coarse) and (min-width: 900px) {
    @container placeholder-table not (min-width: 640px) {
      .loading :global(.cinder-table__body .cinder-table__row) {
        min-block-size: calc(
          var(
              --row-roomy-wide-touch,
              var(--row-roomy-touch, var(--row-roomy, var(--row-phone-touch)))
            ) -
            var(--rule, 0px)
        );
      }
      .note {
        block-size: var(--note-roomy-wide-touch, var(--note-phone));
      }
    }
  }
  @media (pointer: coarse) {
    @container placeholder-table (min-width: 607px) and (max-width: 639.98px) {
      .loading :global(.cinder-table__body .cinder-table__row) {
        min-block-size: calc(
          var(
              --row-roomy-wide-touch,
              var(--row-roomy-touch, var(--row-roomy, var(--row-phone-touch)))
            ) -
            var(--rule, 0px)
        );
      }
      .note {
        block-size: var(--note-roomy-wide-touch, var(--note-phone));
      }
    }
  }
  /* A block placeholder has no table to ask, so it follows the screen. */
  @media (max-width: 699px) {
    .block {
      block-size: var(--block-phone);
    }
  }
</style>

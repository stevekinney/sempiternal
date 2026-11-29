<script lang="ts">
  // The one place a collection decides between its three states, so every list reads alike.
  //   loading: placeholders in the shape of what is coming, from Cinder's Skeleton, with the real
  //            column labels, so nothing moves when the rows arrive;
  //   empty:   Cinder's EmptyState under the page header, in the content column, with its own
  //            action and none of the page's filters or counts (the page header's primary action
  //            moves into the state, so a region has one filled primary);
  //   loaded:  the page's own content.
  // The prototype's "Example state" control sets the state; a real page sets it from its request.
  import type { Snippet } from 'svelte';
  import { EmptyState, Skeleton, Table, VisuallyHidden } from '@lostgradient/cinder';
  import { prototype } from '../state.svelte';

  /** Heights are `[wide, phone]` in pixels, measured from the loaded content, so the placeholder reserves the room the content takes and nothing moves when it arrives. */
  type Pair = [number, number] | [number, number, number];
  type Shape =
    | { kind: 'table'; labels: string[]; rows: number; /** One row's height. */ row: Pair; /** What sits under the table, such as a load-more line. */ footer?: number; /** Each column's width in pixels, as the loaded table sets it; a column left out shares what remains. */ widths?: (number | undefined)[]; /** Each column's alignment, as the loaded table sets it. */ align?: ('start' | 'end')[]; /** Rows hold a link that has a 44px block to land on under a touch pointer, so a placeholder row is at least that tall there. */ touch?: boolean; /** With `touch`, one row's height under a touch pointer at tablet width, when it is more than the wide row's. */ touchRow?: number }
    | { kind: 'grouped'; rows: number; leading?: boolean }
    | { kind: 'blocks'; /** Whether blocks sit a page gap apart, as separate sections do. */ spaced?: boolean; /** Each block's height and the text lines it holds. */ blocks: { height: Pair; lines: number; /** The surface the content sits on: text lines on the page, a card, or a grouped list of rows. */ as?: 'lines' | 'card' | 'grouped' }[] };
  type Empty = { title: string; description: string; icon?: string; actions?: { label: string; href?: string; onclick?: () => void; variant?: 'primary' | 'secondary' }[]; kind?: 'first-use' | 'done' };
  let { noun, shape, empty, forceEmpty = false, placeholder, children }: { noun: string; shape: Shape; /** A page that has two or more columns draws its own placeholder from the same blocks as the loaded page; `shape` then only says what the page is. */ placeholder?: Snippet; empty: Empty; /** The page has nothing to list whatever the example state says. */ forceEmpty?: boolean; children: Snippet } = $props();
  const mode = $derived(prototype.example === 'loading' ? 'loading' : forceEmpty || prototype.example === 'empty' ? 'empty' : 'loaded');

  const widths = ['70%', '45%', '55%', '35%', '60%', '40%'];
</script>

<div class="gate" data-state-gate={mode}>
{#if mode === 'loading'}
  {#if placeholder}
    <div class="drawn" role="status" aria-busy="true">
      <VisuallyHidden>Loading {noun}</VisuallyHidden>
      <Skeleton>{@render placeholder()}</Skeleton>
    </div>
  {:else if shape.kind === 'table'}
    <div class="loading" class:touch={shape.touch} role="status" aria-busy="true" style={`--row: ${shape.row[0]}px; --row-phone: ${shape.row[1]}px${shape.touchRow ? `; --row-touch: ${shape.touchRow}px` : ''}`}>
      <VisuallyHidden>Loading {noun}</VisuallyHidden>
      <Table caption={`Loading ${noun}`} fit stackBelow="640px">
        <Table.Header>
          <Table.Row>{#each shape.labels as label, column (label)}<Table.HeaderCell style={shape.widths?.[column] ? `inline-size: ${shape.widths[column]}px` : undefined} align={shape.align?.[column] === 'end' ? 'right' : 'left'}>{label}</Table.HeaderCell>{/each}</Table.Row>
        </Table.Header>
        <Table.Body>
          {#each { length: shape.rows } as _, row (row)}
            <Table.Row>
              {#each shape.labels as label, column (label)}
                <Table.Cell as={column === 0 ? 'th' : 'td'}><span class="cell" class:end={shape.align?.[column] === 'end'}><Skeleton height="1rem" width={widths[(row + column) % widths.length]} /></span></Table.Cell>
              {/each}
            </Table.Row>
          {/each}
        </Table.Body>
      </Table>
      {#if shape.footer}<div class="footer" style={`--footer: ${shape.footer}px`}></div>{/if}
    </div>
  {:else if shape.kind === 'blocks'}
    <div class="blocks" class:spaced={shape.spaced} role="status" aria-busy="true">
      <VisuallyHidden>Loading {noun}</VisuallyHidden>
      <Skeleton>
        {#each shape.blocks as block, index (index)}
          <div class="block" style={`--block: ${block.height[0]}px; --block-phone: ${block.height[1]}px${block.height[2] ? `; --block-mid: ${block.height[2]}px` : ''}`}>{#if block.as === 'grouped'}<Skeleton variant="grouped" rows={block.lines} />{:else if block.as === 'card'}<Skeleton variant="card" lines={block.lines} />{:else}<Skeleton lines={block.lines} width={widths[index % widths.length]} />{/if}</div>
        {/each}
      </Skeleton>
    </div>
  {:else}
    <Skeleton variant="grouped" rows={shape.rows} leading={shape.leading} trailing label={`Loading ${noun}`} />
  {/if}
{:else if mode === 'empty'}
  <EmptyState headingLevel={2} kind={empty.kind ?? 'first-use'} title={empty.title} description={empty.description} actions={empty.actions}>
    {#snippet icon()}{#if empty.icon}<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">{@html empty.icon}</svg>{/if}{/snippet}
  </EmptyState>
{:else}
  {@render children()}
{/if}
</div>

<style>
  /* The same gap as the page's own column, so a gate adds no space of its own. */
  .gate { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  .gate:empty { display: none; }
  /* A placeholder row is as tall as the row it stands for: the table's own row padding is 17px
     above and below the content, so the cell holds the rest. */
  .cell { display: flex; align-items: center; inline-size: 100%; flex: 1 1 auto; min-block-size: calc(var(--row) - 17px); }
  .cell.end { justify-content: flex-end; }
  .footer { block-size: var(--footer); margin-block-start: var(--cinder-space-6); }
  .blocks :global(.cinder-skeleton-group) { display: grid; gap: 0; }
  .blocks.spaced :global(.cinder-skeleton-group) { display: grid; gap: var(--cinder-space-6); }
  .block { block-size: var(--block); overflow: hidden; }
  @media (pointer: coarse) and (min-width: 700px) { .loading.touch .cell { min-block-size: max(calc(var(--row-touch, var(--row)) - 17px), 44px); } }
  @media (min-width: 700px) and (max-width: 1099px) { .block { block-size: var(--block-mid, var(--block)); } }
  @media (max-width: 699px) {
    .cell { min-block-size: 0; }
    /* A stacked row is one block; its height is the loaded row's. */
    .loading :global(.cinder-table__body .cinder-table__row) { min-block-size: var(--row-phone); }
    .block { block-size: var(--block-phone); }
  }
</style>

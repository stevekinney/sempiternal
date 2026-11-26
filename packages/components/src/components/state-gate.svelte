<script lang="ts">
  // The one place a collection decides between its three states, so every list reads alike.
  //   loading: placeholders in the shape of what is coming, from Cinder's Skeleton, with the real
  //            column labels, so the page reserves the room the rows will take;
  //   empty:   Cinder's EmptyState under the page header, in the content column, with its own
  //            action and none of the page's filters or counts;
  //   loaded:  the page's own content.
  // The page decides the state from its own request; the gate only draws it.
  import type { Snippet } from 'svelte';
  import {
    EmptyState,
    Skeleton,
    Table,
    VisuallyHidden,
  } from '@lostgradient/cinder';

  /** A height in pixels for the wide table and for the stacked phone row. */
  type Pair = [number, number];
  type Shape =
    | {
        kind: 'table';
        labels: string[];
        /** How many rows the table will have, when the page knows; otherwise a typical count. */
        rows: number;
        /** One loaded row's height, measured from the real rows, wide and stacked. */
        row?: Pair;
      }
    | { kind: 'grouped'; rows: number; leading?: boolean; trailing?: boolean }
    | {
        kind: 'blocks';
        /** Whether the blocks sit a page gap apart, as separate sections do. */
        spaced?: boolean;
        blocks: {
          height: Pair;
          lines: number;
          as?: 'lines' | 'card' | 'grouped';
        }[];
      };
  type Empty = {
    title: string;
    description?: string;
    /** A sentence that names records in monospace; it sits under the title, where the description would. */
    detail?: Snippet;
    kind?: 'first-use' | 'filtered' | 'done' | 'blocked' | 'not-found';
    /** For a `filtered` state: the one action, which puts the filters back. */
    onClearFilters?: () => void;
    icon?: Snippet;
    actions?: { label: string; href?: string; onclick?: () => void }[];
  };

  let {
    state,
    noun,
    shape,
    empty,
    children,
  }: {
    state: 'loading' | 'empty' | 'loaded';
    /** What is loading, such as `namespaces`: it names the loading region for assistive technology. */
    noun: string;
    shape: Shape;
    /** What an empty collection says. Left out by a gate that only ever loads or shows content. */
    empty?: Empty;
    children?: Snippet;
  } = $props();

  const widths = ['70%', '45%', '55%', '35%', '60%', '40%'];
</script>

<div class="gate" data-state-gate={state}>
  {#if state === 'loading'}
    {#if shape.kind === 'table'}
      <div
        class="loading"
        role="status"
        aria-busy="true"
        style={`--row: ${shape.row?.[0] ?? 0}px; --row-phone: ${shape.row?.[1] ?? 0}px`}
      >
        <VisuallyHidden>Loading {noun}</VisuallyHidden>
        <Table caption={`Loading ${noun}`} fit stackBelow="640px">
          <Table.Header>
            <Table.Row>
              {#each shape.labels as label (label)}
                <Table.HeaderCell>{label}</Table.HeaderCell>
              {/each}
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {#each { length: shape.rows } as _, row (row)}
              <Table.Row>
                {#each shape.labels as label, column (label)}
                  <Table.Cell as={column === 0 ? 'th' : 'td'}>
                    <span class="cell">
                      <Skeleton
                        height="1rem"
                        width={widths[(row + column) % widths.length]}
                      />
                    </span>
                  </Table.Cell>
                {/each}
              </Table.Row>
            {/each}
          </Table.Body>
        </Table>
      </div>
    {:else if shape.kind === 'blocks'}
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
              style={`--block: ${block.height[0]}px; --block-phone: ${block.height[1]}px`}
            >
              {#if block.as === 'grouped'}
                <Skeleton variant="grouped" rows={block.lines} />
              {:else if block.as === 'card'}
                <Skeleton variant="card" lines={block.lines} />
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
    {:else}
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
    >
      {#if empty.detail}{@render empty.detail()}{/if}
    </EmptyState>
  {:else}
    {@render children?.()}
  {/if}
</div>

<style>
  /* The same gap as the page's own column, so a gate adds no space of its own. */
  .gate {
    display: grid;
    gap: var(--cinder-space-6);
    min-inline-size: 0;
  }
  .gate:empty {
    display: none;
  }
  /* A placeholder row is as tall as the row it stands for: the table's own row padding is 17px
     above and below the content, so the cell holds the rest. */
  .cell {
    display: flex;
    align-items: center;
    inline-size: 100%;
    flex: 1 1 auto;
    min-block-size: calc(var(--row) - 17px);
  }
  .blocks :global(.cinder-skeleton-group) {
    display: grid;
    gap: 0;
  }
  .blocks.spaced :global(.cinder-skeleton-group) {
    display: grid;
    gap: var(--cinder-space-6);
  }
  .block {
    block-size: var(--block);
    overflow: hidden;
  }
  /* An empty state sits on the page's left edge like everything else, the words under the title
     and the action beneath them, never floating centred (design rule 5). Cinder draws it centred,
     so the gate re-aligns it for every page. The detail sentence takes the description's place. */
  .gate :global(.cinder-empty-state) {
    align-items: flex-start;
    text-align: start;
    padding-block: var(--cinder-space-6) 0;
  }
  .gate :global(.cinder-empty-state-title) {
    order: 1;
  }
  .gate :global(.cinder-empty-state-description) {
    order: 2;
  }
  .gate :global(.cinder-empty-state-details) {
    order: 2;
    margin-block-start: 0;
    font-size: var(--cinder-text-sm);
    line-height: var(--cinder-leading-normal);
    color: var(--cinder-text-muted);
  }
  .gate :global(.cinder-empty-state-details:empty) {
    display: none;
  }
  .gate :global(.cinder-empty-state-action) {
    order: 3;
    justify-content: flex-start;
  }
  @media (max-width: 699px) {
    .cell {
      min-block-size: 0;
    }
    /* A stacked row is one block; its height is the loaded row's. */
    .loading :global(.cinder-table__body .cinder-table__row) {
      min-block-size: var(--row-phone);
    }
    .block {
      block-size: var(--block-phone);
    }
  }
</style>

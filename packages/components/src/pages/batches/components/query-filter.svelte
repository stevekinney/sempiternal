<script lang="ts">
  // The one control that adds a filter to the batch's query: the Executions page's own Add filter
  // panel (`executions/components/add-filter.svelte`), opened in the same popover below its button,
  // so the attribute, operator and value flow is the same markup and the same behaviour in both
  // places (design row R21). A submitted predicate is written onto the end of the query text.
  import { Button, Popover } from '@lostgradient/cinder';
  import AddFilter from '../../executions/components/add-filter.svelte';
  import {
    serializePredicate,
    type Catalog,
    type Predicate,
  } from '../../executions/lib/query-parts.js';

  let {
    catalog,
    attributes,
    onretry,
    onadd,
  }: {
    catalog: Catalog;
    attributes: 'ready' | 'loading' | 'failed';
    onretry: () => void;
    /** Receives the predicate as query text, such as `WorkflowType = 'order'`. */
    onadd: (predicate: string) => void;
  } = $props();

  let open = $state(false);
  let anchor = $state<HTMLElement | null>(null);

  const initialFocus = (panel: HTMLElement) =>
    panel.querySelector<HTMLElement>(
      '[id$="-first"], [id$="-list"], [role="radio"], textarea',
    ) ?? panel.querySelector<HTMLElement>('input, button');
  const unique = $props.id();
</script>

<span class="trigger" bind:this={anchor}>
  <Button
    variant="secondary"
    size="sm"
    label="Add filter"
    aria-haspopup="dialog"
    aria-expanded={open}
    onclick={() => (open = !open)}
  />
</span>

<Popover
  bind:open
  triggerRef={anchor}
  {initialFocus}
  offset={8}
  label="Add a filter"
  placement="bottom-start"
  sheetBelow="640px"
  role="dialog"
>
  {#if open}
    <AddFilter
      idPrefix={`batch-filter-${unique}`}
      {catalog}
      {attributes}
      {onretry}
      onsubmit={(predicate: Predicate) => {
        open = false;
        onadd(serializePredicate(catalog, predicate));
      }}
      oncancel={() => (open = false)}
    />
  {/if}
</Popover>

<style>
  .trigger {
    display: inline-flex;
    justify-self: start;
  }
</style>

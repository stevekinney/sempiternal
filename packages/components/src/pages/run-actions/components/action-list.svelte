<script lang="ts">
  // The actions a run can take, each with what it does and whether this run and this connection
  // allow it. Rows the run's state rules out sit together under one line that says why, so the
  // reason is said once. Where the list does not fit beside the panel it is a Select, and the
  // stylesheet (not a script) decides which of the two is drawn, so the first paint is right.
  import { SelectableRow, Select, Text } from '@lostgradient/cinder';
  import {
    heldLine,
    unavailableHeading,
    type ActionId,
  } from '../lib/actions.js';
  import { getActionsModel } from '../model.svelte.js';

  const model = getActionsModel();
  const rows = $derived(model.rows);
  const available = $derived(rows.filter((row) => row.available));
  const unavailable = $derived(rows.filter((row) => !row.available));
  const heading = $derived(unavailableHeading(model.closed));
  const describe = (row: (typeof rows)[number]) =>
    row.held === null ? row.description : heldLine(row.held);
  /** The Select has no second line, so a row that cannot be used says so after its name. */
  const optionLabel = (row: (typeof rows)[number]) =>
    !row.available
      ? `${row.title} (${heading.slice(4).toLowerCase()})`
      : row.held === null
        ? row.title
        : `${row.title} (${heldLine(row.held).toLowerCase()})`;
</script>

{#snippet row(item: (typeof rows)[number])}
  <SelectableRow
    selected={item.id === model.chosen.id}
    selectedState="current"
    onclick={() => model.choose(item.id)}
  >
    {#snippet title()}<span
        class:unavailable={!item.available || item.held !== null}
      >
        {item.title}
      </span>{/snippet}
    {#snippet description()}{describe(item)}{/snippet}
  </SelectableRow>
{/snippet}

<div class="list">
  <nav class="rows" aria-label="Actions on this run">
    {#each available as item (item.id)}
      {@render row(item)}
    {/each}
    {#if unavailable.length}
      <div class="heading">
        <Text variant="caption" as="p">{heading}</Text>
      </div>
      {#each unavailable as item (item.id)}
        {@render row(item)}
      {/each}
    {/if}
  </nav>
  <div class="select">
    <Select
      id="action"
      label="Action"
      value={model.chosen.id}
      onValueChange={(next: string) => model.choose(next as ActionId)}
      options={rows.map((item) => ({
        value: item.id,
        label: optionLabel(item),
      }))}
    />
  </div>
</div>

<style>
  .list {
    min-inline-size: 0;
  }
  .rows {
    display: grid;
    gap: var(--cinder-space-1);
  }
  /* Text that is not on a surface sits on the page's own edge. */
  .heading {
    margin-block-start: var(--cinder-space-3);
  }
  /* A row this run or connection rules out reads as muted; it stays clickable for the reason. */
  .unavailable {
    color: var(--cinder-text-muted);
  }
  .select {
    display: none;
  }
  @media (max-width: 699px) {
    .rows {
      display: none;
    }
    .select {
      display: block;
    }
  }
</style>

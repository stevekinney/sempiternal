<script lang="ts">
  // The control area above the Executions rows: the kinds, the applied filters, the ways to add one
  // and the query line. The Visibility query is the only state. Everything here is a projection of
  // it: the Status and Type chips are the page's own choice chips, every other predicate is a chip
  // this component draws from the filter chip styles (so it can reopen its editor), and whatever the
  // chips cannot say is gathered into one Custom query chip. Each change rewrites one predicate and
  // writes the whole text back through `onquery`.
  import {
    Button,
    Checkbox,
    CheckboxGroup,
    Popover,
    Segment,
    SegmentedControl,
    Text,
    Textarea,
    Tooltip,
  } from '@lostgradient/cinder';
  import { tick, untrack } from 'svelte';
  import { unreportedAttributes } from '../lib/query-clauses.js';
  import AddFilter from './add-filter.svelte';
  import FilterSheet from './filter-sheet.svelte';
  import {
    chipLabel,
    chipsOf,
    fullText,
    parseQuery,
    serializeParts,
    statusLabel,
    statusOptions,
    valueText,
    type Catalog,
    type Chip,
    type Part,
    type Predicate,
  } from '../lib/query-parts.js';

  type Props = {
    /** The committed query. */
    query: string;
    onquery: (query: string) => void;
    /** The kinds of execution, each with the count the server gave (or none while it is read). */
    segments: {
      value: string;
      label: string;
      name: string;
      count: number | 'pending' | undefined;
    }[];
    segmentValue: string;
    onsegment: (value: string) => void;
    /** The attributes the query is read against and the add flow offers. */
    catalog: Catalog;
    /** Workflow types and ids from the rows already loaded, for the pickers and the suggestions. */
    typeNames: string[];
    workflowIds: string[];
    /** How many runs each status has under the other filters, when the server has said. */
    statusCounts?: Record<string, number> | undefined;
    /** The view whose query is in the box, if any. */
    view?: { name: string; tooltip: string } | null;
    onviewexit: () => void;
    /** The page is showing something that has no query (activities, Nexus). */
    disabled?: boolean;
    attributes?: 'ready' | 'loading' | 'failed';
    /** The add flow's Try again, when the attribute list did not load. */
    onretryattributes?: () => void;
    /** The server refused the committed query. */
    rejected?: boolean;
    /** The names of the attributes the namespace reports, which the box is checked against once they are known. */
    reportedNames?: string[];
  };
  let {
    query,
    onquery,
    segments,
    segmentValue,
    onsegment,
    catalog,
    typeNames,
    workflowIds,
    statusCounts,
    view = null,
    onviewexit,
    disabled = false,
    attributes = 'ready',
    onretryattributes = () => {},
    rejected = false,
    reportedNames = [],
  }: Props = $props();

  // ------------------------------------------------------------------ the query as parts
  const parsed = $derived(parseQuery(catalog, query));
  let lastGood = $state.raw<Part[]>([]);
  $effect.pre(() => {
    if (!parsed.rejected) lastGood = parsed.parts;
  });
  const parts = $derived(parsed.rejected ? lastGood : parsed.parts);
  const chips = $derived(chipsOf(catalog, parts));
  const statusChip = $derived(chips.find((chip) => chip.kind === 'status'));
  const typeChip = $derived(chips.find((chip) => chip.kind === 'type'));

  const write = (next: Part[]) => onquery(serializeParts(catalog, next));
  const without = (indexes: number[]) =>
    parts.filter((_, index) => !indexes.includes(index));
  const predicateFor = (attribute: string, values: string[]): Predicate => ({
    kind: 'predicate',
    attribute,
    operator: values.length > 1 ? 'IN' : '=',
    values,
  });
  function setChoice(
    attribute: 'ExecutionStatus' | 'WorkflowType',
    chip: Chip | undefined,
    values: readonly string[],
  ) {
    const index = chip && 'index' in chip ? chip.index : -1;
    if (!values.length) return index >= 0 ? write(without([index])) : undefined;
    const next = predicateFor(attribute, [...values]);
    write(
      index >= 0
        ? parts.map((part, at) => (at === index ? next : part))
        : [...parts, next],
    );
  }

  // ------------------------------------------------------------------ applied chips, in the order the query has them
  // Every applied predicate is one item here, whatever kind it is, so the row and the phone's Filter
  // sheet list them in the order the text does.
  type Item = {
    key: string;
    kind: 'view' | 'status' | 'type' | 'predicate' | 'custom';
    label: string;
    shown: string;
    text: string;
    tooltip: string;
    mono: boolean;
    chip?: Chip;
    index: number;
  };
  const items = $derived.by<Item[]>(() => {
    const list: Item[] = [];
    if (view)
      list.push({
        key: 'view',
        kind: 'view',
        label: 'View',
        shown: view.name,
        text: `View: ${view.name}`,
        tooltip: view.tooltip,
        mono: false,
        index: -1,
      });
    for (const chip of chips) {
      if (chip.kind === 'status' || chip.kind === 'type') {
        const label = chip.kind === 'status' ? 'Status' : 'Type';
        const shown =
          chip.kind === 'status'
            ? chip.values.map(statusLabel).join(', ')
            : chip.values.join(', ');
        list.push({
          key: chip.kind,
          kind: chip.kind,
          label,
          shown,
          text: `${label}: ${shown}`,
          tooltip: `${label} ${shown}`,
          mono: false,
          chip,
          index: chip.index,
        });
      } else if (chip.kind === 'custom') {
        list.push({
          key: chip.key,
          kind: 'custom',
          label: 'Custom query',
          shown: chip.text,
          text: `Custom query: ${chip.text}`,
          tooltip: chip.text,
          mono: true,
          chip,
          index: chip.indexes[0] ?? 0,
        });
      } else {
        const label = chipLabel(chip.predicate);
        const shown = valueText(catalog, chip.predicate);
        list.push({
          key: chip.key,
          kind: 'predicate',
          label,
          shown,
          text: `${label}: ${shown}`,
          tooltip: fullText(catalog, chip.predicate),
          mono: label === chip.predicate.attribute,
          chip,
          index: chip.index,
        });
      }
    }
    return list;
  });

  // ------------------------------------------------------------------ the add chips
  // The shortcuts for the four common attributes, then Add filter for the long tail. An attribute
  // that already has a chip is not offered again. Add filter is always in the row; a shortcut that
  // does not fit leaves the row, and Add filter still reaches the attribute it stood for.
  const shortcuts = $derived([
    ...(statusChip ? [] : [{ key: 'status', label: 'Status' }]),
    ...(typeChip ? [] : [{ key: 'type', label: 'Type' }]),
    { key: 'add-started', label: 'Started' },
    { key: 'add-workflow-id', label: 'Workflow ID' },
  ]);
  // The shortcuts that do not fit beside the applied chips, found by measuring the row.
  let unfit = $state<string[]>([]);
  let filtersElement = $state<HTMLElement | null>(null);
  let chipElements = $state<Record<string, HTMLElement | null>>({});
  let measured = $state(false);
  // The applied chips wider than 10rem: only these give way when the row is short of room.
  let wide = $state<string[]>([]);
  // A row too narrow to give every applied chip a readable width, and Add filter its own, wraps.
  let wrapped = $state(false);
  function fit() {
    const row = filtersElement;
    if (!row || row.clientWidth === 0) return;
    // Applied chips shrink to give Add filter room, so their own width is read with the shrinking
    // switched off for the moment it takes to measure; nothing is painted in between.
    row.style.setProperty('--applied-shrink', '0');
    row.style.setProperty('--applied-maximum', 'none');
    const gap = Number.parseFloat(getComputedStyle(row).columnGap) || 8;
    const all = [...row.querySelectorAll<HTMLElement>('[data-chip]')];
    const fixed = all.filter((chip) => chip.dataset.chip !== 'shortcut');
    // Each applied chip keeps its own width up to 10rem and a wider one gives way down to 10rem
    // (`.filters .applied[data-wide]`), so a short chip is never cut beside a wide one.
    const rem =
      Number.parseFloat(getComputedStyle(document.documentElement).fontSize) ||
      16;
    const added = fixed.find((chip) => chip.dataset.chip === 'add');
    const widest = fixed
      .filter((chip) => chip !== added && chip.offsetWidth > 10 * rem)
      .map((chip) => chip.dataset.chipKey ?? '');
    if (widest.join() !== wide.join()) wide = widest;
    const least =
      fixed
        .filter((chip) => chip !== added)
        .reduce((sum, chip) => sum + Math.min(chip.offsetWidth, 10 * rem), 0) +
      (added?.offsetWidth ?? 0) +
      gap * Math.max(fixed.length - 1, 0);
    if (least > row.clientWidth) {
      row.style.removeProperty('--applied-shrink');
      row.style.removeProperty('--applied-maximum');
      // No shortcut fits then: what is applied takes the lines it needs, and Add filter reaches the rest.
      wrapped = true;
      const dropped = all
        .filter((chip) => chip.dataset.chip === 'shortcut')
        .map((chip) => chip.dataset.key ?? '');
      if (dropped.join() !== unfit.join()) unfit = dropped;
      measured = true;
      return;
    }
    wrapped = false;
    let used =
      fixed.reduce((sum, chip) => sum + chip.offsetWidth, 0) +
      gap * Math.max(fixed.length - 1, 0);
    const kept: string[] = [];
    let room = true;
    for (const chip of all.filter((item) => item.dataset.chip === 'shortcut')) {
      used += chip.offsetWidth + gap;
      room = room && used <= row.clientWidth;
      if (room) kept.push(chip.dataset.key ?? '');
    }
    row.style.removeProperty('--applied-shrink');
    row.style.removeProperty('--applied-maximum');
    const next = all
      .filter(
        (chip) =>
          chip.dataset.chip === 'shortcut' &&
          !kept.includes(chip.dataset.key ?? ''),
      )
      .map((chip) => chip.dataset.key ?? '');
    if (next.join() !== unfit.join()) unfit = next;
    measured = true;
  }
  $effect(() => {
    void items;
    void shortcuts;
    const row = filtersElement;
    if (!row) return;
    const observer = new ResizeObserver(fit);
    observer.observe(row);
    void tick().then(fit);
    void document.fonts?.ready.then(fit);
    return () => observer.disconnect();
  });

  function removeKey(key: string) {
    if (key === 'view') return onviewexit();
    const item = items.find((entry) => entry.key === key);
    if (!item?.chip) return;
    if (item.chip.kind === 'status' || item.chip.kind === 'type')
      return write(without([item.chip.index]));
    write(
      without(
        item.chip.kind === 'custom'
          ? item.chip.indexes
          : [item.chip.kind === 'predicate' ? item.chip.index : -1],
      ),
    );
  }
  const findAdd = () =>
    document.querySelector<HTMLElement>('.filters [data-chip="add"] button');
  // After a removal focus lands on the chip that took the removed one's place, the one before it
  // when the last was removed, and Add filter when none is left (the Filter button on a phone, where
  // the chips are in the sheet).
  async function afterRemove(key: string) {
    const position = items
      .filter((entry) => entry.kind !== 'view')
      .findIndex((entry) => entry.key === key);
    removeKey(key);
    // The query is committed to the address, so the chip is gone a moment later, not on the next tick.
    for (let attempt = 0; attempt < 60; attempt += 1) {
      await tick();
      if (
        !document.querySelector(`.filters [data-chip-key="${CSS.escape(key)}"]`)
      )
        break;
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    const chipButtons = [
      ...document.querySelectorAll<HTMLElement>('.filters .applied .chip-text'),
    ];
    (
      chipButtons[Math.min(Math.max(position, 0), chipButtons.length - 1)] ??
      (seen(findAdd()) ? findAdd() : null) ??
      phoneButton()?.querySelector('button') ??
      null
    )?.focus();
  }

  // ------------------------------------------------------------------ the one popover
  type Mode =
    | {
        kind: 'add';
        attribute?: string;
        lock?: boolean;
        ranges?: boolean;
        label: string;
      }
    | { kind: 'edit'; chip: Extract<Chip, { kind: 'predicate' }> }
    | { kind: 'choice'; attribute: 'ExecutionStatus' | 'WorkflowType' }
    | { kind: 'custom'; chip: Extract<Chip, { kind: 'custom' }> };
  let open = $state(false);
  let mode = $state.raw<Mode>({ kind: 'add', label: 'Add a filter' });
  let anchor = $state<HTMLElement | null>(null);
  let epoch = $state(0);
  let popoverOffset = $state(8);
  let phoneWrapper = $state<HTMLElement | null>(null);
  const phoneButton = () => phoneWrapper;
  let sheetOpen = $state(false);
  // The Filter sheet is a modal drawer, and it hands focus back to its button as it finishes closing,
  // so what a row opens waits until it has closed: opened sooner, the new panel would lose focus to
  // the button and be dismissed with it.
  let afterSheet: (() => void) | undefined;
  const later = (action: () => void) => {
    afterSheet = action;
    sheetOpen = false;
  };
  const seen = (element: HTMLElement | null) =>
    !!element && element.getClientRects().length > 0;
  let queryBox: HTMLElement | null = $state(null);
  // The phone's two-line cap on the query box starts once the app runs: the sheet that holds the
  // rest of the text needs script, so the page drawn without it shows the whole query.
  let ready = $state(false);
  $effect(() => {
    ready = true;
  });
  function show(next: Mode, event: Event | HTMLElement | null) {
    mode = next;
    const target =
      event instanceof HTMLElement
        ? event
        : event
          ? ((event.currentTarget as HTMLElement | null) ?? null)
          : null;
    // One anchor for every panel: the chip that was pressed, or the Filter button on a phone.
    anchor =
      [target, phoneWrapper?.querySelector<HTMLElement>('button') ?? null].find(
        (candidate) => seen(candidate ?? null),
      ) ?? target;
    // The panel opens at the chip's left edge but below the query line under the row, so the person
    // sees the whole query while they build a clause. The offset is the distance from the chip to
    // the line's end.
    const line = queryBox?.getBoundingClientRect();
    const from = anchor?.getBoundingClientRect();
    popoverOffset =
      line && from && from.bottom <= line.top + 1
        ? Math.round(line.bottom - from.bottom + 8)
        : 8;
    epoch += 1;
    open = true;
  }
  function edit(item: Item, target: HTMLElement | null) {
    if (!item.chip || item.kind === 'view') return;
    if (item.chip.kind === 'status')
      show({ kind: 'choice', attribute: 'ExecutionStatus' }, target);
    else if (item.chip.kind === 'type')
      show({ kind: 'choice', attribute: 'WorkflowType' }, target);
    else if (item.chip.kind === 'custom')
      show({ kind: 'custom', chip: item.chip }, target);
    else if (item.chip.kind === 'predicate')
      show({ kind: 'edit', chip: item.chip }, target);
  }
  const addChips: Record<string, Mode> = {
    status: { kind: 'choice', attribute: 'ExecutionStatus' },
    type: { kind: 'choice', attribute: 'WorkflowType' },
    'add-started': {
      kind: 'add',
      attribute: 'StartTime',
      lock: true,
      ranges: true,
      label: 'Started',
    },
    'add-workflow-id': {
      kind: 'add',
      attribute: 'WorkflowId',
      lock: true,
      label: 'Workflow ID',
    },
    'add-filter': { kind: 'add', label: 'Add a filter' },
  };
  // The popover hands focus back to its opener as it closes, and the new chip only exists once the
  // query has been read again, so the chip takes focus as soon as it is there and keeps it past the
  // hand-back, unless the person has moved on.
  function focusChipAt(index: number) {
    let tries = 0;
    const timer = setInterval(() => {
      tries += 1;
      const chip = document.querySelector<HTMLElement>(
        `.filters [data-part-index="${index}"]`,
      );
      const active = document.activeElement;
      const lost = !active || active === document.body || active === anchor;
      if (chip && seen(chip) && active !== chip && lost) chip.focus();
      if (tries > 30 || (chip && document.activeElement === chip && tries > 4))
        clearInterval(timer);
    }, 50);
  }
  function addPredicate(predicate: Predicate) {
    open = false;
    const index = parts.length;
    write([...parts, predicate]);
    focusChipAt(index);
  }
  function editPredicate(index: number, predicate: Predicate) {
    open = false;
    write(parts.map((part, at) => (at === index ? predicate : part)));
    focusChipAt(index);
  }
  // Focus lands where the work is: the value when the attribute is already chosen, the attribute when it is not.
  const initialFocus = (panel: HTMLElement) =>
    panel.querySelector<HTMLElement>(
      '[id$="-first"], [id$="-list"], [role="radio"], textarea',
    ) ?? panel.querySelector<HTMLElement>('input, button');
  let customDraft = $state('');
  let customError = $state<string | undefined>(undefined);
  function commitCustom(chip: Extract<Chip, { kind: 'custom' }>) {
    const next = parseQuery(catalog, customDraft);
    if (next.rejected) {
      customError = 'This has an unclosed quote or parenthesis.';
      return;
    }
    const first = chip.indexes[0] ?? parts.length;
    const kept = parts.filter((_, index) => !chip.indexes.includes(index));
    kept.splice(Math.min(first, kept.length), 0, ...next.parts);
    open = false;
    write(kept);
  }
  $effect(() => {
    if (mode.kind === 'custom') {
      customDraft = mode.chip.text;
      customError = undefined;
    }
  });

  // ------------------------------------------------------------------ the query line
  // The text starts as the committed query, so the server's first paint already shows every applied predicate.
  let draft = $state(untrack(() => query));
  let editing = $state(false);
  $effect(() => {
    if (!editing) draft = query;
  });
  // Enter and leaving the box commit what was typed. Only typing makes a draft, so a box that was not
  // typed in never writes its text back over a query that has changed under it.
  function commit() {
    if (!editing) return;
    editing = false;
    if (draft.trim() !== query.trim()) onquery(draft.trim());
    else draft = query;
  }
  function keydown(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      commit();
    } else if (event.key === 'Escape') {
      draft = query;
      editing = false;
    }
  }
  // A refused query takes focus, so the person lands where the fix is.
  $effect(() => {
    if (rejected)
      void tick().then(() => queryBox?.querySelector('textarea')?.focus());
  });
  // A clause on an attribute the namespace does not report is the server's to reject, and a person
  // can see why before pressing Enter: the box is read as it is typed. It is said once the list is
  // known, and not once the server has already refused the query. The name is in the identifier
  // face, as it is in the chip and the box.
  const unreported = $derived(
    attributes === 'ready' && !rejected && reportedNames.length > 0
      ? unreportedAttributes(draft, reportedNames)
      : [],
  );
  const queryDescription = $derived(unreported.length > 0);

  const suggestions = (attribute: string): string[] =>
    attribute === 'WorkflowType'
      ? typeNames
      : attribute === 'WorkflowId'
        ? workflowIds
        : attribute === 'ExecutionStatus'
          ? statusOptions.map((item) => item.value)
          : [];
</script>

{#snippet plus()}
  <svg
    viewBox="0 0 24 24"
    width="12"
    height="12"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <path d="M12 5v14M5 12h14" />
  </svg>
{/snippet}
{#snippet cross()}
  <svg
    class="cross"
    viewBox="0 0 24 24"
    width="12"
    height="12"
    fill="none"
    stroke="currentColor"
    stroke-width="2"
    stroke-linecap="round"
    aria-hidden="true"
  >
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
{/snippet}

{#snippet appliedChip(item: Item)}
  <span
    class="chip applied"
    bind:this={chipElements[item.key]}
    data-chip="applied"
    data-chip-key={item.key}
    data-applied=""
    data-wide={wide.includes(item.key) ? '' : undefined}
    data-static={item.kind === 'view' ? '' : undefined}
  >
    {#if item.kind === 'view'}
      <!-- The view is not a predicate: it names where the text came from. Removing it keeps the query. -->
      <!-- Focusable so the as-of time in its tooltip is reachable from the keyboard. -->
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <span
        class="trigger chip-text"
        tabindex="0"
        role="group"
        aria-label={`View: ${view?.name}. ${view?.tooltip}`}
      >
        <span class="label">View:</span>
        <span class="value shown">{item.shown}</span>
      </span>
    {:else}
      <button
        type="button"
        class="trigger chip-text"
        data-part-index={item.index}
        aria-haspopup="dialog"
        aria-label={`Edit filter ${item.text}`}
        onclick={(event) => edit(item, event.currentTarget as HTMLElement)}
        onkeydown={(event) => {
          if (event.key === 'Delete' || event.key === 'Backspace') {
            event.preventDefault();
            void afterRemove(item.key);
          }
        }}
      >
        <span
          class="label"
          class:identifier={item.mono && item.kind !== 'custom'}
        >
          {item.label}:
        </span>
        <span class="value shown" class:identifier={item.kind === 'custom'}>
          {item.shown}
        </span>
      </button>
    {/if}
    <button
      type="button"
      class="remove"
      aria-label={`Remove filter ${item.text}`}
      onclick={() => void afterRemove(item.key)}
    >
      {@render cross()}
    </button>
  </span>
  <!-- The tooltip is tied to the chip rather than wrapped around it: a wrapper would be the row's flex item and the chip could not be given its width. -->
  <Tooltip text={item.tooltip} triggerRef={chipElements[item.key] ?? null} />
{/snippet}

<div class="area" data-disabled={disabled ? '' : undefined}>
  <div class="bar">
    <div class="kinds">
      <SegmentedControl
        id="execution-kinds"
        label="Show"
        labelVisible={false}
        value={segmentValue}
        onValueChange={onsegment}
      >
        {#each segments as segment (segment.value)}
          <Segment
            value={segment.value}
            count={segment.count}
            aria-label={segment.count === undefined
              ? segment.name
              : `${segment.name}, ${segment.count === 'pending' ? 'loading' : segment.count}`}
          >
            {segment.label}
          </Segment>
        {/each}
      </SegmentedControl>
    </div>
    {#if !disabled}
      <!-- Every applied filter first, in the order the query has them, then the ways to add one. -->
      <div
        class="filters"
        role="group"
        aria-label="Execution filters"
        data-measured={measured ? '' : undefined}
        data-wrapped={wrapped ? '' : undefined}
        bind:this={filtersElement}
      >
        {#each items as item (item.key)}{@render appliedChip(item)}{/each}
        {#each shortcuts as add (add.key)}
          <span
            class="chip add-chip"
            data-chip="shortcut"
            data-key={add.key}
            data-unfit={unfit.includes(add.key) ? '' : undefined}
            inert={unfit.includes(add.key) || undefined}
          >
            <button
              type="button"
              class="trigger"
              aria-haspopup="dialog"
              onclick={(event) =>
                show(addChips[add.key]!, event.currentTarget as HTMLElement)}
            >
              {@render plus()}<span class="label">
                {add.label}
              </span>
            </button>
          </span>
        {/each}
        <span class="chip add-chip" data-chip="add">
          <button
            type="button"
            class="trigger"
            aria-haspopup="dialog"
            onclick={(event) =>
              show(addChips['add-filter']!, event.currentTarget as HTMLElement)}
          >
            {@render plus()}<span class="label"> Add filter </span>
          </button>
        </span>
      </div>
    {/if}
  </div>

  {#if !disabled}
    <div class="query-row">
      <div
        class="query"
        bind:this={queryBox}
        data-applied={items.length ? '' : undefined}
        data-capped={ready && items.length ? '' : undefined}
      >
        <Textarea
          id="visibility-query"
          aria-label="Visibility query"
          variant="code"
          size="sm"
          rows={1}
          spellcheck={false}
          autocapitalize="off"
          autocomplete="off"
          enterkeyhint="search"
          placeholder="Try WorkflowType = 'order'"
          value={draft}
          aria-invalid={rejected ? 'true' : undefined}
          aria-describedby={queryDescription ? 'query-description' : undefined}
          style="resize: none; min-block-size: var(--query-minimum, 0); max-block-size: var(--query-maximum, 7.5rem); padding-block-end: var(--query-pad-end, var(--cinder-space-1-5));"
          oninput={(event: Event) => {
            editing = true;
            draft = (event.currentTarget as HTMLTextAreaElement).value;
          }}
          onkeydown={keydown}
          onblur={commit}
        />
      </div>
      <!-- On a phone the row's chips do not fit, so the Filter button opens a sheet that lists what is applied with a way to remove each, then the ways to add. -->
      <div class="phone-filter" bind:this={phoneWrapper}>
        <Button
          variant="secondary"
          label={items.length ? `Filter ${items.length}` : 'Filter'}
          aria-label={items.length
            ? `Filter, ${items.length} applied`
            : 'Filter'}
          aria-haspopup="dialog"
          onclick={() => (sheetOpen = true)}
        >
          {#snippet leadingIcon()}
            <svg
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              stroke-width="2"
              stroke-linecap="round"
              stroke-linejoin="round"
              aria-hidden="true"
            >
              <path d="M3 5h18l-7 8v6l-4 2v-8z" />
            </svg>
          {/snippet}
        </Button>
      </div>
    </div>
    {#if queryDescription}
      <Text variant="caption" as="p" id="query-description">
        {#each unreported as name, index (name)}{#if index > 0},
          {/if}<code class="identifier">{name}</code>{/each}
        {unreported.length === 1 ? 'is' : 'are'} not reported by this namespace, so
        the server will refuse {unreported.length === 1 ? 'it' : 'them'} or match
        nothing.
      </Text>
    {/if}
  {/if}
</div>

<FilterSheet
  bind:open={sheetOpen}
  triggerRef={phoneWrapper?.querySelector('button') ?? null}
  items={items.map((item) => ({
    key: item.key,
    label: item.label,
    shown: item.shown,
    text: item.text,
    mono: item.mono,
    editable: item.kind !== 'view',
  }))}
  onedit={(key) => {
    const item = items.find((entry) => entry.key === key);
    if (item)
      later(() => edit(item, phoneWrapper?.querySelector('button') ?? null));
  }}
  onremove={removeKey}
  onadd={(key) => {
    const target = addChips[key];
    if (target)
      later(() => show(target, phoneWrapper?.querySelector('button') ?? null));
  }}
  hasStatus={!!statusChip}
  hasType={!!typeChip}
  onexited={() => {
    const action = afterSheet;
    afterSheet = undefined;
    action?.();
  }}
/>

<Popover
  bind:open
  triggerRef={anchor}
  {initialFocus}
  offset={popoverOffset}
  label={mode.kind === 'custom'
    ? 'Custom query'
    : mode.kind === 'edit'
      ? 'Edit filter'
      : mode.kind === 'choice'
        ? mode.attribute === 'ExecutionStatus'
          ? 'Status'
          : 'Type'
        : mode.label}
  placement="bottom-start"
  sheetBelow="640px"
  role="dialog"
>
  {#key epoch}
    {#if mode.kind === 'custom'}
      {@const chip = mode.chip}
      <div class="custom">
        <Textarea
          id="custom-query-text"
          label="Custom query"
          variant="code"
          size="sm"
          rows={3}
          bind:value={customDraft}
          error={customError}
          spellcheck={false}
        />
        <div class="actions">
          <Button
            variant="primary"
            size="sm"
            label="Done"
            onclick={() => commitCustom(chip)}
          />
        </div>
      </div>
    {:else if mode.kind === 'choice'}
      {@const attribute = mode.attribute}
      {@const chip = attribute === 'ExecutionStatus' ? statusChip : typeChip}
      {@const chosen = chip && 'values' in chip ? chip.values : []}
      {@const options =
        attribute === 'ExecutionStatus'
          ? statusOptions.map((item) => ({
              value: item.value,
              label: item.label,
              count: statusCounts?.[item.value],
            }))
          : [...new Set([...typeNames, ...chosen])].map((value) => ({
              value,
              label: value,
              count: undefined as number | undefined,
            }))}
      <div class="choice">
        <CheckboxGroup
          label={attribute === 'ExecutionStatus' ? 'Status' : 'Type'}
          description="Matches any selected"
        >
          {#each options as option (option.value)}
            <div class="option">
              <Checkbox
                id={`choice-${option.value}`}
                label={option.label}
                aria-describedby={option.count === undefined
                  ? undefined
                  : `choice-${option.value}-count`}
                bind:checked={
                  () => chosen.includes(option.value),
                  (on) =>
                    setChoice(
                      attribute,
                      chip,
                      on
                        ? [...chosen, option.value]
                        : chosen.filter((value) => value !== option.value),
                    )
                }
              />
              {#if option.count !== undefined}
                <span class="count" id={`choice-${option.value}-count`}>
                  {option.count}
                </span>
              {/if}
            </div>
          {/each}
        </CheckboxGroup>
        <div class="actions">
          <Button
            variant="primary"
            size="sm"
            label="Done"
            onclick={() => (open = false)}
          />
        </div>
      </div>
    {:else if mode.kind === 'edit'}
      {@const chip = mode.chip}
      <AddFilter
        idPrefix="edit-filter"
        {catalog}
        initial={chip.predicate}
        heading="Edit filter"
        submitLabel="Save"
        {suggestions}
        {attributes}
        onretry={onretryattributes}
        onsubmit={(predicate) => editPredicate(chip.index, predicate)}
        oncancel={() => (open = false)}
      />
    {:else}
      <AddFilter
        idPrefix="add-filter"
        {catalog}
        attribute={mode.attribute}
        lock={mode.lock ?? false}
        ranges={mode.ranges ?? false}
        heading={mode.attribute
          ? `Add a filter on ${mode.label}`
          : 'Add a filter'}
        {suggestions}
        {attributes}
        onretry={onretryattributes}
        onsubmit={addPredicate}
        oncancel={() => (open = false)}
      />
    {/if}
  {/key}
</Popover>

<style>
  /* Under a touch each kind is a finger tall. Cinder draws a 44px hit area around an option, but the
     control scrolls sideways, which clips that area to the painted box, so the option is as tall as
     the area itself (gap:segmented-control-touch-clip). */
  @media (pointer: coarse) {
    .kinds :global(.cinder-segmented-control-option) {
      min-block-size: var(--cinder-touch-target-min, 2.75rem);
    }
  }
  .area {
    display: grid;
    gap: var(--cinder-space-2);
    min-inline-size: 0;
  }
  .bar {
    display: flex;
    flex-wrap: wrap;
    align-items: flex-start;
    gap: var(--cinder-space-3);
    min-inline-size: 0;
  }
  /* Applied chips never leave the row; a shortcut that does not fit is hidden (measured in fit)
     and Add filter, always last, reaches its attribute. Before the script has measured, nothing
     clips: the row wraps. A wide chip is capped, with its whole text in the query below and in its
     editor, so Add filter stays on the row. */
  .filters {
    position: relative;
    flex: 1 1 14rem;
    min-inline-size: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--cinder-space-2);
  }
  /* A shortcut that does not fit stays in the row so it can be measured again, but out of sight and
     at the row's own start, so it never lengthens the page. */
  .filters .add-chip[data-unfit] {
    position: absolute;
    inset-block-start: 0;
    inset-inline-start: 0;
    visibility: hidden;
    pointer-events: none;
  }
  .filters .add-chip {
    flex: none;
  }
  /* Once the row has been measured it is a single line: the shortcuts that do not fit are gone, and
     an applied chip that is still too wide gives way, ending its value in an ellipsis. */
  .filters[data-measured]:not([data-wrapped]) {
    flex-wrap: nowrap;
  }
  .filters .applied {
    flex: 0 0 auto;
    min-inline-size: 0;
    max-inline-size: var(--applied-maximum, 100%);
  }
  /* Only a chip wider than 10rem gives way, so a short chip keeps its whole text beside a wide one. */
  .filters .applied[data-wide] {
    flex-shrink: var(--applied-shrink, 1);
  }
  .filters[data-measured]:not([data-wrapped]) .applied[data-wide] {
    min-inline-size: 10rem;
  }
  .chip-text {
    min-inline-size: 0;
    max-inline-size: 100%;
  }
  .shown {
    min-inline-size: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  /* The chips are the kit's own: Cinder draws the chips of a FilterBar from FilterBar's own style,
     and that style is only in the page when a FilterBar is, which this page no longer draws (the
     production build leaves it out). The look is FilterBar's: a dashed chip waits for a value, a
     tinted solid one is applied (gap:filterbar-composition). */
  .chip {
    display: inline-flex;
    align-items: center;
    box-sizing: border-box;
    min-block-size: var(--cinder-control-height-md);
    border: 1px dashed var(--cinder-border-control);
    border-radius: var(--cinder-radius-full);
    background: transparent;
    color: var(--cinder-text-default);
    font-size: var(--cinder-text-sm);
    line-height: var(--cinder-leading-tight);
    white-space: nowrap;
    transition:
      background-color var(--cinder-duration-fast) var(--cinder-ease-standard),
      border-color var(--cinder-duration-fast) var(--cinder-ease-standard);
  }
  .chip[data-applied] {
    border-style: solid;
    border-color: var(--cinder-accent-border);
    background: var(--cinder-accent-background);
    color: var(--cinder-accent-text);
  }
  .trigger,
  .remove {
    appearance: none;
    display: inline-flex;
    align-items: center;
    gap: var(--cinder-space-1);
    margin: 0;
    border: none;
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }
  .trigger {
    align-self: stretch;
    padding-inline: var(--cinder-space-3);
    border-radius: var(--cinder-radius-full);
  }
  .cross {
    flex: none;
  }
  .chip[data-applied] .trigger {
    padding-inline-end: var(--cinder-space-1);
    border-start-end-radius: 0;
    border-end-end-radius: 0;
  }
  .chip[data-static] .trigger {
    cursor: default;
  }
  .value {
    font-weight: var(--cinder-font-semibold);
  }
  /* The label gives way to the ellipsis, never the control: the cross keeps its size. */
  .remove {
    flex: none;
    align-self: stretch;
    justify-content: center;
    padding-inline: var(--cinder-space-2);
    border-start-end-radius: var(--cinder-radius-full);
    border-end-end-radius: var(--cinder-radius-full);
  }
  /* A finger needs 44px inside the chip's own 1px edge, and the query box, a text field, is drawn at
     the touch height itself: it has no hit area to reach past its painted box. */
  @media (pointer: coarse) {
    .chip {
      min-block-size: calc(var(--cinder-touch-target-min, 2.75rem) + 2px);
    }
    .query {
      --query-minimum: var(--cinder-touch-target-min, 2.75rem);
    }
  }
  @media (hover: hover) {
    .chip:not([data-applied]):hover {
      background: var(--cinder-surface-hover);
    }
  }
  .trigger:focus-visible,
  .remove:focus-visible {
    outline: var(--cinder-ring-width) solid transparent;
    box-shadow:
      0 0 0 var(--cinder-ring-offset) var(--cinder-ring-offset-color),
      0 0 0 calc(var(--cinder-ring-offset) + var(--cinder-ring-width))
        var(--cinder-ring-color);
  }
  @media (forced-colors: active) {
    .trigger:focus-visible,
    .remove:focus-visible {
      outline: var(--cinder-ring-width) solid ButtonText;
    }
  }
  .query-row {
    display: flex;
    align-items: center;
    gap: var(--cinder-space-2);
    min-inline-size: 0;
  }
  .query {
    flex: 1 1 auto;
    min-inline-size: 0;
  }
  .phone-filter {
    display: none;
    flex: none;
  }
  .identifier {
    font-family: var(--cinder-font-mono);
  }
  .custom {
    display: grid;
    gap: var(--cinder-space-3);
    padding: var(--cinder-space-3);
    inline-size: min(28rem, calc(100vw - 2rem));
    box-sizing: border-box;
  }
  .choice {
    display: grid;
    gap: var(--cinder-space-3);
    padding: var(--cinder-space-3);
    inline-size: min(20rem, calc(100vw - 2rem));
    box-sizing: border-box;
  }
  /* A count is a fact about the row, so it sits at the row's end in the muted face, apart from the name. */
  .option {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--cinder-space-3);
  }
  .count {
    color: var(--cinder-text-muted);
    font-size: var(--cinder-text-sm);
    font-variant-numeric: tabular-nums;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
  }
  @media (max-width: 639px) {
    /* A phone has the kinds on a row, then the query with the Filter button beside it, which opens the sheet. */
    .bar {
      align-items: stretch;
    }
    .filters {
      display: none;
    }
    .phone-filter {
      display: block;
    }
    /* The query is the main field and a text field, so it is drawn at the touch height itself, and
       with filters applied it stops at two lines and scrolls inside once the app runs: the sheet has the whole
       text, and the page drawn without script has no sheet, so there the box shows every line. */
    .query {
      --query-minimum: var(--cinder-touch-target-min, 2.75rem);
    }
    /* Two whole lines and no more: the box has no bottom padding while it is capped, or the top of
       a third line would show in it. Its border and top padding are all that is added to the lines. */
    .query[data-capped] {
      --query-pad-end: 0px;
      --query-maximum: calc(
        2 * var(--cinder-text-sm) * var(--cinder-leading-normal) +
          var(--cinder-space-1-5) + 2px
      );
    }
    .choice,
    .custom {
      padding: 0;
      inline-size: 100%;
    }
  }
</style>

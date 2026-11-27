<script lang="ts">
  // One typed flow for a Visibility predicate: the attribute, an operator in plain words that suits
  // its type, and a value control that follows both. The footer holds exactly two equal buttons and
  // nothing else; a type is a suffix on its attribute, a scope is its group. The button is never
  // disabled: a value that is missing or wrong is explained under its own field, and focus goes
  // there. It edits too: a chip's popover is this form with the attribute locked.
  import {
    Button,
    Combobox,
    DatePicker,
    FormField,
    Input,
    NumberInput,
    Segment,
    SegmentedControl,
    Select,
    TagInput,
    Text,
  } from '@lostgradient/cinder';
  import { tick, untrack } from 'svelte';
  import {
    operatorsByType,
    typeLabel,
    type AttributeType,
  } from '../lib/query-clauses.js';
  import {
    attributeNamed,
    predicateFrom,
    validate,
    type Catalog,
    type Predicate,
    type Problem,
  } from '../lib/query-parts.js';

  type Props = {
    idPrefix: string;
    /** The attributes the namespace reports, with their types. */
    catalog: Catalog;
    /** The predicate being edited; the attribute is then locked. */
    initial?: Predicate | null;
    /** An attribute to start on, locked when `lock` is set (the Started and Workflow ID shortcuts). */
    attribute?: string;
    lock?: boolean;
    /** Whether to offer the quick time ranges (Started only). */
    ranges?: boolean;
    /** Values worth suggesting for an attribute, taken from rows already loaded. */
    suggestions?: (attribute: string) => string[];
    /** Whether the server's attribute list is still loading or failed to load. */
    attributes?: 'ready' | 'loading' | 'failed';
    heading?: string;
    submitLabel?: string;
    /** Try again, when the attribute list did not load. */
    onretry?: () => void;
    onsubmit: (predicate: Predicate) => void;
    oncancel: () => void;
  };
  let {
    idPrefix,
    catalog,
    initial = null,
    attribute: start,
    lock = false,
    ranges = false,
    suggestions = () => [],
    attributes = 'ready',
    heading = 'Add a filter',
    submitLabel = 'Add filter',
    onretry = () => {},
    onsubmit,
    oncancel,
  }: Props = $props();

  const stripZone = (value: string) =>
    value.replace(/Z$/, '').replace(/\.\d+$/, '');
  const typeOf = (name: string): AttributeType =>
    attributeNamed(catalog, name)?.type ?? 'unknown';
  const firstOperator = (name: string) =>
    operatorsByType[typeOf(name)][0]?.value ?? '=';
  const listLike = (operator: string) =>
    operator === 'IN' || operator === 'NOT IN';

  // The form starts from what it is opened with; a later change to the props is a different form.
  const seeded = untrack(() => ({ initial, start }));
  const startName = seeded.initial?.attribute ?? seeded.start ?? '';
  let attributeName = $state(startName);
  let operatorValue = $state(
    seeded.initial?.operator ?? (startName ? firstOperator(startName) : ''),
  );
  const seed = (index: number) => {
    const value = seeded.initial?.values[index] ?? '';
    return seeded.initial !== null &&
      typeOf(seeded.initial.attribute) === 'datetime'
      ? stripZone(value)
      : value;
  };
  let first = $state(
    seeded.initial && !listLike(seeded.initial.operator) ? seed(0) : '',
  );
  let second = $state(seeded.initial?.operator === 'BETWEEN' ? seed(1) : '');
  let list = $state<string[]>(
    seeded.initial && listLike(seeded.initial.operator)
      ? [...seeded.initial.values]
      : [],
  );
  let typed = $state('');
  let problem = $state<Problem | undefined>(undefined);
  let form: HTMLFormElement | undefined = $state();

  const fieldIds = $derived({
    attribute: `${idPrefix}-attribute`,
    operator: `${idPrefix}-operator`,
    first: `${idPrefix}-first`,
    second: `${idPrefix}-second`,
    list: `${idPrefix}-list`,
    choice: `${idPrefix}-choice`,
  });

  // The attribute list opens below its field, inside the phone's sheet (Cinder's own docked list
  // renders below the viewport inside a sheet). The sheet is as tall as its content and grows only
  // while the list is open, so it never reserves room it is not using.
  let listing = $state(false);
  $effect(() => {
    const input = form?.querySelector<HTMLElement>(
      `#${CSS.escape(fieldIds.attribute)}`,
    );
    if (!input) return;
    const read = () =>
      (listing = input.getAttribute('aria-expanded') === 'true');
    const observer = new MutationObserver(read);
    observer.observe(input, {
      attributes: true,
      attributeFilter: ['aria-expanded'],
    });
    read();
    return () => observer.disconnect();
  });

  // Pressing Try again takes the focus to a button that goes away when the list loads, and the list
  // closes with it. When the retry succeeds the list opens again where the person was working, unless
  // they have since moved to another control.
  let retrying = $state(false);
  $effect(() => {
    if (!retrying || attributes !== 'ready') return;
    retrying = false;
    const input = form?.querySelector<HTMLElement>(
      `#${CSS.escape(fieldIds.attribute)}`,
    );
    const away = document.activeElement;
    if (
      !input ||
      (away !== null && away !== document.body && !form?.contains(away))
    )
      return;
    void tick().then(() => {
      input.focus();
      if (input.getAttribute('aria-expanded') !== 'true') input.click();
    });
  });

  const known = $derived(attributeNamed(catalog, attributeName));
  const type = $derived<AttributeType>(known?.type ?? 'unknown');
  const operators = $derived(operatorsByType[type]);
  const operator = $derived(
    operators.find((item) => item.value === operatorValue) ?? operators[0]!,
  );
  const unlocked = $derived(!lock && !initial);

  function chooseAttribute(next: string) {
    if (next === attributeName) return;
    attributeName = next;
    operatorValue = next ? firstOperator(next) : '';
    first = '';
    second = '';
    list = [];
    typed = '';
    problem = undefined;
  }
  function chooseOperator(next: string) {
    operatorValue = next;
    problem = undefined;
    if (
      !(
        operatorsByType[type].find((item) => item.value === next)?.needs ===
        'two'
      )
    )
      second = '';
    if (!listLike(next) && list.length === 1 && !first) first = list[0] ?? '';
  }

  async function focusProblem(found: { field: string }) {
    await tick();
    const id =
      found.field === 'choice'
        ? undefined
        : (fieldIds as Record<string, string>)[found.field];
    const target = id
      ? form?.querySelector<HTMLElement>(`#${CSS.escape(id)}`)
      : form?.querySelector<HTMLElement>('[role="radio"]');
    target?.focus();
  }
  async function submit() {
    if (!attributeName.trim()) {
      problem = { field: 'first', message: 'Choose an attribute first.' };
      form?.querySelector<HTMLElement>('input')?.focus();
      return;
    }
    const text = (typed || first).trim();
    const entered =
      type === 'keyword' &&
      !listLike(operator.value) &&
      operator.needs === 'one'
        ? text
        : first;
    const found = validate(type, operator, entered, second, list);
    if (found) {
      problem = found;
      await focusProblem(found);
      return;
    }
    problem = undefined;
    onsubmit(
      predicateFrom(attributeName, type, operator, entered, second, list),
    );
  }

  // The query carries no relative values, so a range resolves to an absolute time at the moment it is chosen.
  const quick = [
    { label: 'Last hour', seconds: 3600 },
    { label: 'Last day', seconds: 86_400 },
    { label: 'Last 7 days', seconds: 604_800 },
  ];
  function applyRange(seconds: number) {
    onsubmit({
      kind: 'predicate',
      attribute: 'StartTime',
      operator: '>',
      values: [
        new Date(Date.now() - seconds * 1000)
          .toISOString()
          .replace(/\.\d+Z$/, 'Z'),
      ],
    });
  }

  // The two attributes most filters are on come first, in a group of their own.
  const common = ['WorkflowId', 'TaskQueue'];
  const options = $derived(
    [
      ...common.flatMap((name) => catalog.filter((item) => item.name === name)),
      ...catalog.filter((item) => !common.includes(item.name)),
    ].map((item) => ({
      value: item.name,
      label: item.name,
      suffix: typeLabel[item.type].toLowerCase(),
      group: common.includes(item.name) ? 'Common' : item.scope,
    })),
  );
  const closedOnly = ['CloseTime', 'ExecutionDuration', 'StateTransitionCount'];
  const valueLabel = $derived(
    operator.needs === 'two'
      ? 'From'
      : operator.needs === 'list'
        ? 'Values'
        : 'Value',
  );
  const description = $derived(
    type === 'text'
      ? 'Matches whole words, not part of a word.'
      : closedOnly.includes(attributeName)
        ? 'Only closed runs have this one, so running runs are left out.'
        : type === 'keyword-list' && attributeName === 'BuildIds'
          ? 'Entries look like versioned:<id>.'
          : type === 'unknown' && attributeName
            ? "The server did not report this attribute's type, so only is and is not are offered, and the value goes exactly as written."
            : undefined,
  );
  const suggested = $derived(suggestions(attributeName));
  const booleans = [
    { value: 'true', label: 'True' },
    { value: 'false', label: 'False' },
  ];
  const numberOf = (value: string) =>
    value.trim() === '' || Number.isNaN(Number(value)) ? null : Number(value);
  const clear = () => (problem = undefined);
  const errorFor = (field: Problem['field']) =>
    problem?.field === field ? problem.message : undefined;
  const loadError = $derived(
    attributes === 'failed'
      ? {
          title: 'The attribute list did not load',
          description: 'Type a query in the box instead.',
          retryLabel: 'Try again',
        }
      : undefined,
  );

  // Enter in a value control adds. A combobox settles its own text on Enter without submitting, so
  // unless a suggestion is highlighted the form takes the Enter and adds; with one highlighted, Enter
  // still chooses it. Escape from an attribute list with nothing typed has nothing to dismiss, so one
  // press closes the whole panel (Cinder's combobox opens its list on focus and keeps the first
  // Escape for itself).
  // A phone shows this form in Cinder's bottom sheet, and Cinder's combobox chooses an option on
  // mousedown, which takes the list away before mouseup. The browser then fires the click on the
  // nearest element both presses share, the sheet's own dialog, and the sheet reads a click on its
  // dialog as one on its backdrop and closes with the attribute just chosen. A press that began on
  // an option never reaches the sheet's close (gap:combobox-sheet-click).
  $effect(() => {
    if (!form) return;
    let optionPressedAt = Number.NEGATIVE_INFINITY;
    const press = (event: MouseEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('.cinder-combobox__option') !== null
      )
        optionPressedAt = event.timeStamp;
    };
    const click = (event: MouseEvent) => {
      if (
        event.target instanceof HTMLDialogElement &&
        event.target.contains(form ?? null) &&
        event.timeStamp - optionPressedAt < 1000
      ) {
        event.stopPropagation();
        optionPressedAt = Number.NEGATIVE_INFINITY;
      }
    };
    document.addEventListener('mousedown', press, true);
    document.addEventListener('click', click, true);
    return () => {
      document.removeEventListener('mousedown', press, true);
      document.removeEventListener('click', click, true);
    };
  });

  // Enter on a highlighted suggestion chooses it, and the choice is what adds: one press, not two.
  let adding = false;
  function keydown(event: KeyboardEvent) {
    const target = event.target as HTMLElement;
    if (!target.matches('.cinder-combobox__input')) return;
    if (event.key === 'Enter' && target.id !== fieldIds.attribute) {
      if (
        target.getAttribute('aria-expanded') !== 'true' ||
        !target.getAttribute('aria-activedescendant')
      ) {
        event.preventDefault();
        event.stopPropagation();
        void submit();
      } else {
        adding = true;
        setTimeout(() => (adding = false));
      }
    } else if (event.key === 'Escape' && !(target as HTMLInputElement).value) {
      event.preventDefault();
      event.stopPropagation();
      oncancel();
    }
  }
</script>

<form
  bind:this={form}
  class="add-filter"
  data-listing={listing ? attributes : undefined}
  aria-label={heading}
  novalidate
  onsubmit={(event) => {
    event.preventDefault();
    void submit();
  }}
  onkeydowncapture={keydown}
>
  {#if ranges}
    <div class="ranges" role="group" aria-label="Quick time range">
      {#each quick as item (item.label)}<Button
          variant="secondary"
          size="sm"
          label={item.label}
          onclick={() => applyRange(item.seconds)}
        />{/each}
    </div>
  {/if}
  <Combobox
    id={fieldIds.attribute}
    label="Attribute"
    size="sm"
    placeholder="Search attributes"
    options={attributes === 'failed' ? [] : options}
    value={attributeName}
    onValueChange={chooseAttribute}
    disabled={!unlocked}
    loading={attributes === 'loading'}
    loadingLabel="Loading attributes"
    {loadError}
    onRetry={() => {
      retrying = true;
      onretry();
    }}
    sheetBelow={false}
    error={errorFor('first') && !attributeName ? problem?.message : undefined}
  />
  {#if attributeName}
    <div
      class="fields"
      data-wide={(type === 'datetime' || operator.needs === 'two') &&
      operator.needs !== 'none'
        ? ''
        : undefined}
    >
      <Select
        id={fieldIds.operator}
        label="Operator"
        size="sm"
        value={operator.value}
        onValueChange={chooseOperator}
        options={operators.map((item) => ({
          value: item.value,
          label: item.label,
        }))}
      />
      {#if operator.needs !== 'none'}
        {#if type === 'boolean'}
          <SegmentedControl
            id={fieldIds.choice}
            label="Value"
            labelVisible
            size="sm"
            value={first}
            onValueChange={(next: string) => {
              first = next;
              clear();
            }}
          >
            {#each booleans as item (item.value)}<Segment value={item.value}>
                {item.label}
              </Segment>{/each}
          </SegmentedControl>
          {#if errorFor('choice')}<Text
              variant="caption"
              as="p"
              id={`${idPrefix}-choice-error`}
            >
              {errorFor('choice')}
            </Text>{/if}
        {:else if operator.needs === 'list'}
          <FormField
            id={`${fieldIds.list}-field`}
            label={valueLabel}
            error={errorFor('list')}
          >
            <TagInput
              id={fieldIds.list}
              value={list}
              onValueChange={(next: string[]) => {
                list = next;
                clear();
              }}
              commitOnSubmit
              placeholder="Type a value, then Enter"
              validate={(tag: string) =>
                type === 'integer'
                  ? /^-?\d+$/.test(tag.trim()) ||
                    'Enter a whole number, such as 100.'
                  : type === 'double'
                    ? /^-?\d+(\.\d+)?$/.test(tag.trim()) ||
                      'Enter a number, such as 400.50.'
                    : true}
            />
          </FormField>
        {:else if type === 'integer' || type === 'double'}
          <NumberInput
            id={fieldIds.first}
            label={valueLabel}
            size="sm"
            step={type === 'integer' ? 1 : undefined}
            value={numberOf(first)}
            onValueChange={(next: number | null) => {
              first = next === null ? '' : String(next);
              clear();
            }}
            error={errorFor('first')}
          />
          {#if operator.needs === 'two'}
            <NumberInput
              id={fieldIds.second}
              label="To"
              size="sm"
              step={type === 'integer' ? 1 : undefined}
              value={numberOf(second)}
              onValueChange={(next: number | null) => {
                second = next === null ? '' : String(next);
                clear();
              }}
              error={errorFor('second')}
            />
          {/if}
        {:else if type === 'datetime'}
          <DatePicker
            id={fieldIds.first}
            label={`${operator.needs === 'two' ? 'From' : 'Time'} (UTC)`}
            granularity="second"
            value={first || undefined}
            onValueChange={(next: string | undefined) => {
              first = next ?? '';
              clear();
            }}
            error={errorFor('first')}
          />
          {#if operator.needs === 'two'}
            <DatePicker
              id={fieldIds.second}
              label="To (UTC)"
              granularity="second"
              value={second || undefined}
              onValueChange={(next: string | undefined) => {
                second = next ?? '';
                clear();
              }}
              error={errorFor('second')}
            />
          {/if}
        {:else if type === 'keyword' && suggested.length > 0}
          <Combobox
            id={fieldIds.first}
            label={valueLabel}
            size="sm"
            placeholder="An exact value"
            options={suggested.map((item) => ({ value: item, label: item }))}
            customValueAllowed
            value={first}
            onValueChange={(next: string) => {
              first = next;
              clear();
              if (adding) {
                adding = false;
                void tick().then(submit);
              }
            }}
            bind:textInputValue={typed}
            error={errorFor('first')}
            noMatchLabel={(text: string) =>
              text === '' ? 'Type a value' : `Add ${text} as written`}
            sheetBelow={false}
          />
        {:else}
          <Input
            id={fieldIds.first}
            label={valueLabel}
            size="sm"
            value={first}
            oninput={(event: Event) => {
              first = (event.currentTarget as HTMLInputElement).value;
              clear();
            }}
            error={errorFor('first')}
          />
        {/if}
      {/if}
    </div>
    {#if description}<Text variant="caption" as="p">{description}</Text>{/if}
  {/if}
  <div class="footer">
    <Button variant="secondary" size="sm" label="Cancel" onclick={oncancel} />
    <Button type="submit" variant="primary" size="sm" label={submitLabel} />
  </div>
</form>

<style>
  .add-filter {
    display: grid;
    gap: var(--cinder-space-3);
    inline-size: min(30rem, calc(100vw - 2rem));
    max-inline-size: 100%;
    padding: var(--cinder-space-3);
    box-sizing: border-box;
  }
  .ranges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
  }
  /* The operator and the value share a row where there is room, and stack where there is not. Every
     field carries its own label, so a field that wraps its label cannot push the others off the row's top. */
  .fields {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--cinder-space-3);
    align-items: start;
    min-inline-size: 0;
  }
  .footer {
    display: flex;
    justify-content: flex-end;
    gap: var(--cinder-space-2);
    align-items: center;
  }
  /* Inside the phone sheet the sheet already insets its content, so the form shares the title's edge. */
  @media (max-width: 639px) {
    .add-filter {
      padding: 0;
      inline-size: 100%;
    }
    /* While the attribute list is open the sheet makes room for it: a long list scrolls inside its own capped height, a loading or failed one is a row or two. */
    .add-filter[data-listing='ready'] {
      padding-block-end: 17rem;
    }
    .add-filter[data-listing='loading'],
    .add-filter[data-listing='failed'] {
      padding-block-end: 9rem;
    }
  }
  /* An attribute name is an identifier, so the listed ones are monospace (gap:combobox-mono: Cinder's
     combobox has no way to set an option's label in the identifier face; its code option puts the
     name after the label, not in it). */
  :global([id$='-attribute-listbox'] .cinder-combobox__option-label) {
    font-family: var(--cinder-font-mono);
  }
  /* The failed list is a message and a button with no options under it, so the rule Cinder draws
     under the message, which parts it from the options, has nothing to part it from
     (gap:combobox-load-error-rule). */
  :global(
    .cinder-combobox__content:has([id$='-attribute-listbox'])
      .cinder-combobox__load-error
  ) {
    border-block-end: 0;
    margin-block-end: 0;
  }
  /* Under a finger each listed attribute is 44px tall (gap:combobox-option-touch: Cinder's option
     row is its tight padding around one line, about 33px, with no touch height of its own). The
     label pads itself to the height the row's own padding leaves, so the whole row is the target and the rule stays
     the one listed above. */
  @media (max-width: 639px) {
    :global([id$='-attribute-listbox'] .cinder-combobox__option-label) {
      display: block;
      padding-block: calc((2.75rem - 2 * var(--cinder-space-1-5) - 1lh) / 2);
    }
  }
  @media (min-width: 640px) {
    .fields {
      grid-template-columns: minmax(0, 11rem) minmax(0, 1fr);
    }
    .fields[data-wide] {
      grid-template-columns: minmax(0, 1fr);
    }
  }
</style>

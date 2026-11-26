<script lang="ts">
  // Builds one Visibility predicate from a Search Attribute, an operator that suits its type, and a
  // value. The attributes and their types are what `namespace.search-attributes` reports. A type
  // decides which operators exist: a keyword can start with a prefix, a number can sit between
  // two, a boolean can only be true or false, and an attribute whose type the server did not
  // report gets the least, with its value sent as written.
  import {
    Badge,
    Button,
    Callout,
    Collapsible,
    FormField,
    Input,
    Select,
    Text,
  } from '@lostgradient/cinder';
  import {
    clause,
    clauseProblem,
    operatorsByType,
    typeLabel,
    unreportedAttributes,
    valueHint,
    type AttributeEntry,
  } from '../lib/query-clauses.js';

  let {
    attributes,
    query,
    rejected = false,
    onadd,
  }: {
    attributes: AttributeEntry[];
    /** The query in the filter, checked against the attributes the namespace reports. */
    query: string;
    /** The server has already refused the query, so predicting that it will is no longer news. */
    rejected?: boolean;
    onadd: (predicate: string) => void;
  } = $props();

  // A clause on an attribute the namespace does not report is the server's to reject, and a person
  // can see why before pressing Enter.
  const unreported = $derived(
    attributes.length === 0
      ? []
      : unreportedAttributes(
          query,
          attributes.map((item) => item.name),
        ),
  );

  let attributeName = $state('');
  let operatorValue = $state('');
  let first = $state('');
  let second = $state('');
  let problem = $state<string | undefined>(undefined);

  // A person's own attributes come first in the menu's default, because they are what a system
  // attribute's menu would not already offer elsewhere on the page.
  const booleanOptions: { value: string; label: string }[] = [
    { value: 'true', label: 'true' },
    { value: 'false', label: 'false' },
  ];
  const attribute = $derived(
    attributes.find((item) => item.name === attributeName) ??
      attributes.find((item) => item.scope === 'This namespace') ??
      attributes[0],
  );
  const operators = $derived(
    attribute === undefined ? [] : operatorsByType[attribute.type],
  );
  const operator = $derived(
    operators.find((item) => item.value === operatorValue) ?? operators[0],
  );

  function chooseAttribute(next: string) {
    attributeName = next;
    const type = attributes.find((item) => item.name === next)?.type;
    operatorValue =
      type === undefined ? '' : (operatorsByType[type][0]?.value ?? '');
    first = '';
    second = '';
    problem = undefined;
  }

  function add() {
    if (attribute === undefined || operator === undefined) return;
    // The boolean menu shows `true` before anything is chosen, so an untouched menu means true.
    const value = attribute.type === 'boolean' && first === '' ? 'true' : first;
    const found = clauseProblem(attribute.type, operator, value, second);
    const predicate = clause(
      attribute.name,
      attribute.type,
      operator,
      value,
      second,
    );
    if (found !== undefined || predicate === undefined) {
      problem = found ?? 'Enter a value';
      return;
    }
    problem = undefined;
    onadd(predicate);
    first = '';
    second = '';
  }
</script>

{#if unreported.length > 0 && !rejected}
  <Callout
    variant="warning"
    title="Search Attribute not reported by this namespace"
  >
    The query names <code>{unreported.join(', ')}</code>, which
    {unreported.length === 1 ? 'is' : 'are'} not in the Search Attributes this namespace
    reports, so the server will refuse it or match nothing.
  </Callout>
{/if}

<Collapsible trigger="Add a filter by attribute type">
  {#if attribute === undefined || operator === undefined}
    <Text variant="caption">
      This namespace has not reported its Search Attributes, so there is nothing
      to build a filter from. Type a query above instead.
    </Text>
  {:else}
    <form
      class="builder"
      onsubmit={(event) => {
        event.preventDefault();
        add();
      }}
    >
      <div class="row">
        <Select
          id="filter-attribute"
          label="Attribute"
          size="sm"
          value={attribute.name}
          onValueChange={chooseAttribute}
          options={attributes.map((item) => ({
            value: item.name,
            label: `${item.name}, ${typeLabel[item.type].toLowerCase()}`,
          }))}
        />
        <Select
          id="filter-operator"
          label="Operator"
          size="sm"
          value={operator.value}
          onValueChange={(next: string) => {
            operatorValue = next;
            problem = undefined;
          }}
          options={operators.map((item) => ({
            value: item.value,
            label: item.label,
          }))}
        />
      </div>
      {#if operator.needs !== 'none'}
        <div class="row">
          {#if attribute.type === 'boolean'}
            <Select
              id="filter-value"
              label="Value"
              size="sm"
              value={first || 'true'}
              onValueChange={(next: string) => (first = next)}
              options={booleanOptions}
            />
          {:else}
            <FormField
              id="filter-value"
              label={operator.needs === 'two'
                ? 'From'
                : operator.needs === 'list'
                  ? 'Values'
                  : 'Value'}
              error={problem}
              description={valueHint[attribute.type]}
            >
              <Input
                id="filter-value"
                size="sm"
                bind:value={first}
                oninput={() => (problem = undefined)}
              />
            </FormField>
            {#if operator.needs === 'two'}
              <FormField id="filter-second" label="To">
                <Input
                  id="filter-second"
                  size="sm"
                  bind:value={second}
                  oninput={() => (problem = undefined)}
                />
              </FormField>
            {/if}
          {/if}
        </div>
      {/if}
      <div class="row">
        <Button
          type="submit"
          variant="secondary"
          size="sm"
          label="Add to the query"
        />
        <Badge size="sm">{typeLabel[attribute.type]}</Badge>
        <Text variant="caption" as="span">{attribute.scope}</Text>
      </div>
      {#if attribute.type === 'unknown'}
        <Text variant="caption">
          The server did not report this attribute's type, so only is and is not
          are offered, and the value goes exactly as written.
        </Text>
      {/if}
    </form>
  {/if}
</Collapsible>

<style>
  code {
    font-family: var(--cinder-font-mono);
    overflow-wrap: anywhere;
  }
  .builder {
    max-inline-size: 28rem;
    display: grid;
    gap: var(--cinder-space-3);
    padding-block-start: var(--cinder-space-3);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
    align-items: end;
  }
</style>

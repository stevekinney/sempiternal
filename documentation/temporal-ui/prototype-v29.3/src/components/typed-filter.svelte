<script lang="ts">
  // Builds one Visibility predicate from a Search Attribute, an operator that suits its type, and a
  // value. A type decides which operators exist: a keyword can start with a prefix, a number can sit
  // between two, a boolean can only be true or false, and an attribute of unknown type gets the
  // least, with its value sent as written.
  import { Badge, Button, Collapsible, FormField, Input, Select, Text } from '@lostgradient/cinder';
  import { attributeTypes, clause, operatorsByType, typeLabel, valueHint } from '../sample-observations';

  let { onadd }: { onadd: (predicate: string) => void } = $props();

  let attributeName = $state('CustomerId');
  let operatorValue = $state('=');
  let first = $state('');
  let second = $state('');
  let problem = $state<string | undefined>(undefined);

  const attribute = $derived(attributeTypes.find((item) => item.name === attributeName) ?? attributeTypes[0]);
  const operators = $derived(operatorsByType[attribute.type]);
  const operator = $derived(operators.find((item) => item.value === operatorValue) ?? operators[0]);

  function chooseAttribute(next: string) {
    attributeName = next;
    const type = attributeTypes.find((item) => item.name === next)!.type;
    operatorValue = operatorsByType[type][0].value;
    first = '';
    second = '';
    problem = undefined;
  }
  function add() {
    const predicate = clause(attribute.name, attribute.type, operator, first, second);
    if (!predicate) {
      problem = operator.needs === 'two' ? 'Enter both ends of the range' : operator.needs === 'list' ? 'Enter at least one value, separated by commas' : 'Enter a value';
      return;
    }
    if (attribute.type === 'integer' && operator.needs !== 'list' && operator.needs !== 'none' && !/^-?\d+$/.test(first.trim())) {
      problem = 'An integer is a whole number';
      return;
    }
    if ((attribute.type === 'double' || attribute.type === 'integer') && operator.needs === 'one' && !Number.isFinite(Number(first))) {
      problem = 'Enter a number';
      return;
    }
    problem = undefined;
    onadd(predicate);
    first = '';
    second = '';
  }
</script>

<Collapsible trigger="Add a filter by attribute type">
  <form class="builder" onsubmit={(event) => { event.preventDefault(); add(); }}>
    <div class="row">
      <Select id="filter-attribute" label="Attribute" size="sm" value={attributeName} onValueChange={chooseAttribute} options={attributeTypes.map((item) => ({ value: item.name, label: `${item.name}, ${typeLabel[item.type].toLowerCase()}` }))} />
      <Select id="filter-operator" label="Operator" size="sm" bind:value={operatorValue} options={operators.map((item) => ({ value: item.value, label: item.label }))} />
    </div>
    {#if operator.needs !== 'none'}
      <div class="row">
        {#if attribute.type === 'boolean'}
          <Select id="filter-value" label="Value" size="sm" value={first || 'true'} onValueChange={(next: string) => (first = next)} options={[{ value: 'true', label: 'true' }, { value: 'false', label: 'false' }]} />
        {:else}
          <FormField id="filter-value" label={operator.needs === 'two' ? 'From' : operator.needs === 'list' ? 'Values' : 'Value'} error={problem} description={valueHint[attribute.type]}>
            <Input id="filter-value" size="sm" bind:value={first} oninput={() => (problem = undefined)} />
          </FormField>
          {#if operator.needs === 'two'}
            <FormField id="filter-second" label="To"><Input id="filter-second" size="sm" bind:value={second} oninput={() => (problem = undefined)} /></FormField>
          {/if}
        {/if}
      </div>
    {/if}
    <div class="row">
      <Button type="submit" variant="secondary" size="sm" label="Add to the query" />
      <Badge size="sm">{typeLabel[attribute.type]}</Badge>
      <Text variant="caption" as="span">{attribute.scope}</Text>
    </div>
    {#if attribute.type === 'unknown'}
      <Text variant="caption">The server did not report this attribute's type, so only is and is not are offered, and the value goes exactly as written.</Text>
    {/if}
  </form>
</Collapsible>

<style>
  .builder { max-inline-size: 28rem; display: grid; gap: var(--cinder-space-3); padding-block-start: var(--cinder-space-3); }
  .row { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: end; }
</style>

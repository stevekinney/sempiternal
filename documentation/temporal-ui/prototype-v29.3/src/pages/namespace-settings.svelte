<script lang="ts">
  import FitTable from '../components/fit-table.svelte';
  import { Badge, Button, PageHeader, Section, Select, SettingRow, Text, Toggle } from '@lostgradient/cinder';
  import CapabilityReason from '../components/capability-reason.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import { capabilityCopy, capabilityFromLink, entryFor, type CapabilityKind } from '../sample-operator';
  import { searchAttributes, workflowRules } from '../sample';
  import { customSearchAttributes, samplePlan } from '../sample-plans';
  import { deepLink } from '../state.svelte';

  // System attributes come with the server; their types are named the way custom ones are.
  const typeName: Record<string, string> = { Keyword: 'keyword', KeywordList: 'keyword-list', Double: 'double' };
  const attributeRows = [
    ...customSearchAttributes.map((item) => ({ id: item.name, name: item.name, type: item.type, scope: 'This namespace' })),
    ...searchAttributes.filter((item) => item.scope === 'System').map((item) => ({ id: item.name, name: item.name, type: typeName[item.type] ?? item.type.toLowerCase(), scope: 'System' })),
  ];
  /** The attribute or rule whose removal is open for review. Only custom attributes can be removed. */
  let reviewing = $state<{ kind: 'attribute' | 'rule'; id: string } | null>(
    deepLink.parameters.review?.startsWith('attribute:') && customSearchAttributes.some((item) => item.name === deepLink.parameters.review?.slice('attribute:'.length)) ? { kind: 'attribute', id: deepLink.parameters.review.slice('attribute:'.length) } : deepLink.parameters.review?.startsWith('rule:') && workflowRules.some((item) => item.id === deepLink.parameters.review?.slice('rule:'.length)) ? { kind: 'rule', id: deepLink.parameters.review.slice('rule:'.length) } : null,
  );

  // `connection.capabilities` for changing the namespace and removing things from it. Retention and archival
  // send directly; removing an attribute or a rule starts from a reviewed plan.
  let capability = $state<CapabilityKind>(capabilityFromLink(deepLink.parameters.capability));
  const held = $derived(capabilityCopy[capability].blocks);
  const heldPlan = $derived(held && capability !== 'plan-required');

  let retention = $state('3');
  let archival = $state(false);
</script>

<PageHeader headingLevel={1} title="Settings" description="Namespace default" />

<CapabilityReason bind:kind={capability} operation="namespace.update, namespace.remove-search-attributes, workflow-rule.delete" selectable exampleLabel="Example: what this connection reports for changing this namespace" />

<Section title="Namespace" level={2}>
  <SettingRow id="retention-setting" label="Retention" description="How long closed runs are kept before they are deleted or archived.">
    {#snippet control()}
      <Select id="retention" disabled={held} bind:value={retention} label="Retention" labelVisible={false} options={[{ value: '1', label: '1 day' }, { value: '3', label: '3 days' }, { value: '30', label: '30 days' }]} />
    {/snippet}
  </SettingRow>
  <SettingRow id="archival-setting" label="History archival" description="Keep histories after retention, where the cluster enables it.">
    {#snippet control()}<Toggle id="archival" label="History archival" labelVisible={false} disabled={held} bind:checked={archival} />{/snippet}
  </SettingRow>
</Section>

<Section title="Search attributes" level={2}>
  <FitTable
    caption="Search attributes"
    columns={[
      { key: 'name', label: 'Name', rowHeader: true, monospace: true },
      { key: 'type', label: 'Type', custom: true },
      { key: 'scope', label: 'Defined by', custom: true },
      { key: 'actions', label: 'Actions', custom: true },
    ]}
    rows={attributeRows}
    reviewId={reviewing?.kind === 'attribute' ? reviewing.id : null}
  >
    {#snippet cell({ row, key, value })}
      {#if key === 'type'}
        <Badge size="sm" monospace variant={value === 'unknown' ? 'warning' : 'neutral'}>{String(value)}</Badge>
      {:else if key === 'actions'}
        {#if row.scope === 'System'}<span class="muted">Built in</span>{:else}<ReviewOpener label="Review removal" ariaLabel={`Review removal of ${row.name}`} active={reviewing?.kind === 'attribute' && reviewing.id === row.name} disabled={heldPlan} onclick={() => (reviewing = { kind: 'attribute', id: String(row.name) })} />{/if}
      {:else}
        <Badge size="sm" variant={value === 'System' ? 'neutral' : 'accent'}>{String(value)}</Badge>
      {/if}
    {/snippet}
  </FitTable>
  <Text variant="caption" as="p">A type of <code>unknown</code> means the server reports a type this toolkit does not name. Removing an attribute is reviewed first, and the values already stored on runs are not rewritten.</Text>
  {#if reviewing?.kind === 'attribute'}
    {#key reviewing.id}<PlanReview prepare={(generation) => samplePlan('namespace.remove-search-attributes', reviewing?.id ?? '', { generation })} onclose={() => (reviewing = null)} />{/key}
  {/if}
</Section>

<Section title="Workflow rules" level={2}>
  <FitTable
    caption="Workflow rules"
    columns={[
      { key: 'id', label: 'Rule', rowHeader: true, monospace: true },
      { key: 'trigger', label: 'When', custom: true },
      { key: 'action', label: 'Then', custom: true },
      { key: 'expires', label: 'Expires' },
      { key: 'actions', label: 'Actions', custom: true },
    ]}
    rows={workflowRules}
    reviewId={reviewing?.kind === 'rule' ? reviewing.id : null}
  >
    {#snippet cell({ row, key, value })}
      {#if key === 'trigger'}Activity <code>chargeCard</code> fails with <code>CardDeclined</code>{:else if key === 'actions'}<ReviewOpener label="Review delete" ariaLabel={`Review delete of ${row.id}`} active={reviewing?.kind === 'rule' && reviewing.id === row.id} disabled={heldPlan} onclick={() => (reviewing = { kind: 'rule', id: String(row.id) })} />{:else}<Badge size="sm" variant="warning">{String(value)}</Badge>{/if}
    {/snippet}
  </FitTable>
  {#if reviewing?.kind === 'rule'}
    {#key reviewing.id}<PlanReview prepare={(generation) => samplePlan('workflow-rule.delete', reviewing?.id ?? '', { generation })} onclose={() => (reviewing = null)} />{/key}
  {/if}
</Section>

<style>
  code { font-family: var(--cinder-font-mono); }
  .muted { color: var(--cinder-text-muted); }
</style>

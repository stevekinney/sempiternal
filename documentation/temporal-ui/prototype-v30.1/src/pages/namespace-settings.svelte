<script lang="ts">
  import FitTable from '../components/fit-table.svelte';
  import ExampleControls from '../components/example-controls.svelte';
  import StateGate from '../components/state-gate.svelte';
  import { Badge, Button, Collapsible, InlineConfirm, PageHeader, Section, Select, SettingRow, Text, Toggle } from '@lostgradient/cinder';
  import CapabilityReason from '../components/capability-reason.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { capabilityCopy, capabilityFromLink, hostEnables, type CapabilityKind } from '../sample-operator';
  import { searchAttributes, workflowRules } from '../sample';
  import { customSearchAttributes, samplePlan } from '../sample-plans';
  import { deepLink } from '../state.svelte';

  // System attributes come with the server; their types are named the way custom ones are.
  const typeName: Record<string, string> = { Keyword: 'keyword', KeywordList: 'keyword-list', Double: 'double' };
  const customRows = customSearchAttributes.map((item) => ({ id: item.name, name: item.name, type: item.type }));
  const systemRows = searchAttributes.filter((item) => item.scope === 'System').map((item) => ({ id: item.name, name: item.name, type: typeName[item.type] ?? item.type.toLowerCase() }));
  const hasUnknown = customRows.some((item) => item.type === 'unknown');
  /** The attribute or rule whose removal is open for review. Only custom attributes can be removed. */
  let reviewing = $state<{ kind: 'attribute' | 'rule'; id: string } | null>(
    deepLink.parameters.review?.startsWith('attribute:') && customSearchAttributes.some((item) => item.name === deepLink.parameters.review?.slice('attribute:'.length)) ? { kind: 'attribute', id: deepLink.parameters.review.slice('attribute:'.length) } : deepLink.parameters.review?.startsWith('rule:') && workflowRules.some((item) => item.id === deepLink.parameters.review?.slice('rule:'.length)) ? { kind: 'rule', id: deepLink.parameters.review.slice('rule:'.length) } : null,
  );

  // `connection.capabilities` for changing the namespace and removing things from it. Retention and archival
  // send directly; removing an attribute or a rule starts from a reviewed plan.
  let capability = $state<CapabilityKind>(capabilityFromLink(deepLink.parameters.capability));
  const held = $derived(capabilityCopy[capability].blocks && capability !== 'plan-required');
  const heldPlan = $derived(held && capability !== 'plan-required');

  // Retention: a longer one applies at once; a shorter one deletes closed runs, so it is confirmed first.
  const retentionOptions = [{ value: '1', label: '1 day' }, { value: '3', label: '3 days' }, { value: '30', label: '30 days' }];
  let retentionServer = $state('3');
  let retention = $state('3');
  let saved = $state<'retention' | 'archival' | null>(null);
  const shortening = $derived(Number(retention) < Number(retentionServer));
  function chooseRetention(next: string) {
    retention = next;
    saved = null;
    if (Number(next) >= Number(retentionServer)) {
      retentionServer = next;
      saved = 'retention';
    }
  }
  function confirmRetention() {
    retentionServer = retention;
    saved = 'retention';
  }
  let archival = $state(false);
  // Example: whether the server serves workflow rules, and whether any exist.
  let rulesExample = $state<'listed' | 'none' | 'off'>(deepLink.parameters.rules === 'none' ? 'none' : deepLink.parameters.rules === 'off' ? 'off' : 'listed');
  const rules = $derived(rulesExample === 'listed' ? workflowRules : []);
</script>

<PageHeader headingLevel={1} title="Namespace settings">
  {#snippet description()}Namespace <code>default</code>{/snippet}
</PageHeader>

<CapabilityReason bind:kind={capability} operation="namespace.update, namespace.remove-search-attributes, workflow-rule.delete" lean selectable inNotes exampleLabel="Example: what this connection reports for changing this namespace" />
<ExampleControls>
  <Select id="rules-example" size="sm" label="Example: workflow rules" value={rulesExample} onValueChange={(next: string) => (rulesExample = next as typeof rulesExample)} options={[{ value: 'listed', label: 'One rule' }, { value: 'none', label: 'No rules' }, { value: 'off', label: 'Rules not enabled on this server' }]} />
</ExampleControls>

<StateGate
  noun="namespace settings"
  shape={{ kind: 'blocks', spaced: true, blocks: [{ height: [200, 300, 200], lines: 3, as: 'grouped' }, { height: [480, 820, 480], lines: 4, as: 'card' }, { height: [186, 380, 206], lines: 3, as: 'card' }] }}
  empty={{ title: 'No settings to show', description: 'The namespace could not be read.', icon: '<circle cx="12" cy="12" r="3" /><path d="M12 3v3M12 18v3M3 12h3M18 12h3" />' }}
>
<div class="page">
  <Section title="Retention and archival" level={2}>
    <div class="settings">
      <div class="setting">
        <SettingRow id="retention-setting" label="Retention" description="How long closed runs are kept before they are deleted or archived.">
          {#snippet control()}
            <div class="control">
              <Select id="retention" disabled={held} value={retention} onValueChange={chooseRetention} label="Retention" labelVisible={false} options={retentionOptions} />
              {#if saved === 'retention'}<StatusBadge word="Saved" tone="success" />{/if}
            </div>
          {/snippet}
        </SettingRow>
        {#if shortening}
          <div class="confirm">
            <Text as="p">Closed runs older than {retention === '1' ? '1 day' : `${retention} days`} will be deleted.</Text>
            <div class="buttons">
              <InlineConfirm presentation="two-press" confirmLabel={`Apply ${retention === '1' ? '1 day' : `${retention} days`}`} armedLabel="Press again to apply" requestKey="retention" destructive onConfirm={confirmRetention} />
              <Button variant="secondary" size="sm" label="Keep it" onclick={() => (retention = retentionServer)} />
            </div>
          </div>
        {/if}
      </div>
      <div class="setting">
        <SettingRow id="archival-setting" label="History archival" description="Keep histories after retention, where the cluster enables it.">
          {#snippet control()}
            <div class="control">
              <Toggle id="archival" label="History archival" labelVisible={false} disabled={held} bind:checked={archival} onValueChange={() => (saved = 'archival')} />
              {#if saved === 'archival'}<StatusBadge word="Saved" tone="success" />{/if}
            </div>
          {/snippet}
        </SettingRow>
      </div>
    </div>
  </Section>

  <Section title="Search attributes" level={2}>
    <div class="stack">
      <FitTable touchLinks
        caption="Custom search attributes"
        columns={[
          { key: 'name', label: 'Name', rowHeader: true, monospace: true },
          { key: 'type', label: 'Type', custom: true },
          { key: 'actions', label: 'Actions', custom: true, hiddenLabel: true },
        ]}
        rows={customRows}
        reviewId={reviewing?.kind === 'attribute' ? reviewing.id : null}
      >
        {#snippet cell({ row, key, value })}
          {#if key === 'type'}
            <Badge size="sm" monospace variant={value === 'unknown' ? 'warning' : 'neutral'}>{String(value)}</Badge>
          {:else if key === 'actions'}
            <ReviewOpener variant="ghost" label="Remove" ariaLabel={`Remove ${row.name}`} active={reviewing?.kind === 'attribute' && reviewing.id === row.name} activeLabel="Removal under review" disabled={heldPlan} onclick={() => (reviewing = { kind: 'attribute', id: String(row.name) })} />
          {/if}
        {/snippet}
      </FitTable>
      {#if hasUnknown}<Text variant="caption" as="p">A type of <code>unknown</code> means the server reports a type this toolkit does not name.</Text>{/if}
      <Collapsible variant="flat" trigger={`System attributes (${systemRows.length})`}>
        <FitTable touchLinks caption="System search attributes" columns={[{ key: 'name', label: 'Name', rowHeader: true, monospace: true }, { key: 'type', label: 'Type', custom: true }]} rows={systemRows}>
          {#snippet cell({ value })}<Badge size="sm" monospace variant="neutral">{String(value)}</Badge>{/snippet}
        </FitTable>
      </Collapsible>
    </div>
    {#if reviewing?.kind === 'attribute'}
      {#key reviewing.id}<PlanReview besideFrom={1100} zone="UTC" revealRow prepare={(generation) => samplePlan('namespace.remove-search-attributes', reviewing?.id ?? '', { generation })} onclose={() => (reviewing = null)} />{/key}
    {/if}
  </Section>

  <Section title="Workflow rules" level={2}>
    {#if rulesExample === 'off'}
      <Text as="p">Turned off for this connection. Whoever runs the host or the server decides whether it is enabled. This page cannot change it. <code class="error-code">workflow-rule.list</code></Text>
    {:else if !rules.length}
      <Text as="p">No workflow rules in this namespace.</Text>
    {:else}
      <FitTable touchLinks
        caption="Workflow rules"
        columns={[
          { key: 'id', label: 'Rule', rowHeader: true, monospace: true },
          { key: 'trigger', label: 'When', custom: true },
          { key: 'action', label: 'Then' },
          { key: 'expires', label: 'Expires' },
          { key: 'actions', label: 'Actions', custom: true, hiddenLabel: true },
        ]}
        rows={rules}
        reviewId={reviewing?.kind === 'rule' ? reviewing.id : null}
      >
        {#snippet cell({ row, key })}
          {#if key === 'trigger'}
            <span class="trigger">Activity <code>{row.activityType}</code> fails with <code>{row.failureType}</code></span>
          {:else if key === 'actions'}
            <ReviewOpener variant="ghost" label="Remove" ariaLabel={`Remove ${row.id}`} active={reviewing?.kind === 'rule' && reviewing.id === row.id} activeLabel="Removal under review" disabled={heldPlan} onclick={() => (reviewing = { kind: 'rule', id: String(row.id) })} />
          {/if}
        {/snippet}
      </FitTable>
    {/if}
    {#if reviewing?.kind === 'rule'}
      {#key reviewing.id}<PlanReview besideFrom={1100} zone="UTC" revealRow prepare={(generation) => samplePlan('workflow-rule.delete', reviewing?.id ?? '', { generation })} onclose={() => (reviewing = null)} />{/key}
    {/if}
  </Section>
</div>
</StateGate>

<style>
  code { font-family: var(--cinder-font-mono); }
  .page { display: grid; gap: var(--cinder-space-7); }
  .stack { display: grid; gap: var(--cinder-space-5); }
  .settings { display: grid; gap: var(--cinder-space-4); }
  .setting { display: grid; gap: var(--cinder-space-3); padding-block-end: var(--cinder-space-4); border-block-end: 1px solid var(--cinder-border-faint); }
  .setting:last-child { border-block-end: 0; padding-block-end: 0; }
  .control { display: inline-flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; }
  .confirm { display: grid; gap: var(--cinder-space-2); justify-items: start; }
  .confirm :global(p) { margin: 0; }
  .buttons { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; }
  /* A trigger wraps between its words, never inside an identifier. */
  .trigger { display: inline; }
  .trigger code { white-space: nowrap; overflow-wrap: normal; word-break: keep-all; }
</style>

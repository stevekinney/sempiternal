<script lang="ts">
  import StateGate from '../components/state-gate.svelte';
  import FitTable from '../components/fit-table.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { Badge, Button, Callout, ChoiceGrid, Link, Meter, PageHeader, Section, Select, Text } from '@lostgradient/cinder';
  import CapabilityReason from '../components/capability-reason.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import { capabilityCopy, capabilityFromLink, digestNote, hostEnables, receiptStoreNote, repeatErrors, repeatExamples, repeatFromLink, writeReceiptCopy, type CapabilityKind } from '../sample-operator';
  import { batchQueries, planErrors, samplePlan, type PlanSample, type Selection } from '../sample-plans';
  import { executionsHref } from '../links';
  import { batches } from '../sample';
  import { deepLink, prototype } from '../state.svelte';

  const linked = deepLink.parameters.batch;

  // What `connection.capabilities` reported for starting and stopping. Both batch flows start from a
  // reviewed plan, so a plan-only host holds nothing back here.
  let capability = $state<CapabilityKind>(capabilityFromLink(deepLink.parameters.capability));
  const held = $derived(capabilityCopy[capability].blocks && capability !== 'plan-required');
  // What the host's receipt store holds for this write, from `receipt.inspect-write`.
  let repeat = $state(repeatFromLink(deepLink.parameters.repeat));
  let inspected = $state(false);
  let reconciled = $state(false);
  $effect(() => {
    void repeat;
    inspected = false;
    reconciled = false;
  });

  // Stopping a running job, or starting one, always goes through a review.
  let reviewing = $state<'start' | 'stop' | null>(deepLink.parameters.review === 'batch-start' ? 'start' : deepLink.parameters.review === 'batch-stop' ? 'stop' : null);
  const running = batches.find((batch) => batch.state === 'Running');
  let queryChoice = $state('narrow');
  let mode = $state<'freeze' | 'live'>('freeze');
  /** The query and mode a plan was last prepared for; changing either one drops back to the form. */
  let preparedFor = $state('');
  const prepared = $derived(preparedFor === `${queryChoice}-${mode}`);
  const queryOption = $derived(batchQueries.find((item) => item.value === queryChoice) ?? batchQueries[0]);
  // What `plan.prepare` does with the query: a frozen query reads up to ten pages and can fail.
  const preparation = $derived.by((): { error: string } | { selection: Selection } => {
    if (mode === 'live') return { selection: { type: 'live-query', query: queryOption.query } };
    if (queryOption.frozen === null) return { error: planErrors.tooLarge };
    if (queryOption.frozen === 0) return { error: planErrors.noRuns };
    return { selection: { type: 'frozen-query', count: queryOption.frozen, query: queryOption.query } };
  });
  const startPlan = (generation: number): PlanSample => ({
    ...samplePlan('batch.start', 'terminate-stuck-approvals', { generation, selection: 'selection' in preparation ? preparation.selection : undefined }),
    title: `Terminate the runs matching “${queryOption.label}”`,
  });
  const stopPlan = (generation: number) => samplePlan('batch.stop', running?.id ?? '', { generation });

  const writeKind = $derived(reviewing === 'stop' ? 'stop' : 'start');
  const jobId = running?.id ?? 'terminate-stuck-approvals';
  const localState = $derived(repeat === 'prepared' ? 'prepared' : 'accepted');
  const repeatError = $derived(repeat === 'conflict' ? repeatErrors.conflict : repeatErrors.reconcile);
  const rows = batches.map((batch) => ({ ...batch, progress: batch.completed / batch.total }));
</script>

<PageHeader headingLevel={1} title="Batches" description="Bulk operations on many runs, newest first. Examples.">
  {#snippet actions()}{#if prototype.example !== 'empty'}<Button variant="primary" size="sm" label="Start a batch" disabled={held} onclick={() => (reviewing = 'start')} />{/if}{/snippet}
</PageHeader>

<CapabilityReason bind:kind={capability} operation="batch.start, batch.stop" selectable viaPlan exampleLabel="Example: what this connection reports for starting and stopping batches" />

<StateGate
  noun="batches"
  shape={{ kind: 'table', labels: ['Batch', 'State', 'Progress', 'Runs matching', 'Actions'], rows: rows.length, row: [66, 170] }}
  empty={{ title: 'No batches yet', description: 'A bulk change to many runs appears here while it runs.', icon: '<path d="M4 7h16M4 12h16M4 17h16" />', actions: [{ label: 'Start a batch', onclick: () => (reviewing = 'start') }] }}
>
<FitTable
  caption="Batches"
  columns={[
    { key: 'id', label: 'Batch', rowHeader: true, custom: true },
    { key: 'state', label: 'State', custom: true },
    { key: 'progress', label: 'Progress', custom: true },
    { key: 'query', label: 'Runs matching', custom: true, optional: true },
    { key: 'actions', label: 'Actions', custom: true },
  ]}
  {rows}
  linkedId={linked}
  reviewId={reviewing === 'stop' && running ? String(running.id) : null}
>
  {#snippet cell({ row, key, value })}
    {#if key === 'id'}
      <span class="stack"><code class="name">{String(value)}</code><Badge size="sm" variant={row.operation === 'Terminate' ? 'danger' : 'neutral'}>{row.operation}</Badge></span>
    {:else if key === 'state'}
      <StatusBadge word={String(value)} />
    {:else if key === 'actions'}
      <!-- A finished batch has nothing to stop, so it has no control and no filler text. -->
      {#if row.state === 'Running'}<ReviewOpener label="Review stop" active={reviewing === 'stop'} disabled={held} onclick={() => (reviewing = 'stop')} />{/if}
    {:else if key === 'progress'}
      <span class="progress">
        <Meter value={Number(value) * 100} ariaLabel={`${row.id} progress`} />
        <span class="counts">
          <Text variant="caption" as="span">{Number(row.completed).toLocaleString('en-US')} of {Number(row.total).toLocaleString('en-US')}</Text>
          {#if row.failed}<Badge size="sm" variant="danger">{row.failed} failed</Badge>{/if}
        </span>
      </span>
    {:else if key === 'query'}
      <Link href={executionsHref(String(value))}><code class="query">{String(value)}</code></Link>
    {/if}
  {/snippet}
</FitTable>
</StateGate>

<Section title="Receipts for batch writes" level={2} description="With a receipt store, the host journals a batch start or stop before it sends it, and again once Temporal accepts it. Examples.">
  <div class="receipts">
  <Select id="receipt-repeat" size="sm" label="Example: what the receipt store holds for this job" value={repeat} onValueChange={(next: string) => (repeat = repeatFromLink(next))} options={repeatExamples} />
  {#if repeat === 'not-configured'}
    <Callout variant="neutral" title="Batch receipts are not configured here">
      This host has no receipt store, so a batch start or stop is kept only by this app, and nothing local stops a repeated request. {hostEnables('batch.start')}
    </Callout>
  {:else if repeat === 'none-found'}
    <Text variant="caption" as="p">The host holds no receipt for job <code>{jobId}</code>, so applying a reviewed plan journals it and sends it. A repeat of the same write would then be refused until it is reconciled.</Text>
  {:else}
    <div class="repeat" data-repeat={repeat}>
      <Callout variant="warning" title={repeatError.title}>
        {repeatError.body} This request is for the {writeKind === 'stop' ? 'stop' : 'start'} of job <code>{jobId}</code> in namespace <code>default</code>. <code class="error-code">{repeatError.code}</code>
      </Callout>
      <div class="checks">
        <Button variant="secondary" size="sm" label="Inspect the local receipt" onclick={() => (inspected = true)} />
        <Button variant="secondary" size="sm" label="Check what Temporal shows" onclick={() => (reconciled = true)} />
      </div>
      {#if inspected}
        <Text as="p"><Badge size="sm" variant={localState === 'accepted' ? 'success' : 'warning'}>{writeReceiptCopy[localState].label}</Badge> {writeReceiptCopy[localState].body} {digestNote}</Text>
      {/if}
      {#if reconciled}
        <Text as="p">
          {#if localState === 'accepted'}Temporal shows batch <code>{jobId}</code> running, 40 of 60 handled and 1 failed.{:else}Temporal shows no batch with job ID <code>{jobId}</code> yet. That fits a write that never arrived, and it fits one still in flight; it does not say which.{/if}
          This is what Temporal shows now. It does not prove that this request caused it.
        </Text>
      {/if}
      <Text variant="caption" as="p">{receiptStoreNote}</Text>
    </div>
  {/if}
  </div>
</Section>

{#if reviewing === 'stop' && running}
  <PlanReview prepare={stopPlan} onclose={() => (reviewing = null)} outcomes={[{ value: 'finished', label: 'The job finished first', message: planErrors.notRunning }]} />
{:else if reviewing === 'start'}
  <section class="start" aria-labelledby="start-title">
    <Text variant="h3" as="h2" id="start-title">Start a batch: terminate runs</Text>
    <Select id="batch-query" bind:value={queryChoice} label="Runs matching" options={batchQueries.map((item) => ({ value: item.value, label: item.label }))} />
    <Text><code class="query">{queryOption.query}</code></Text>
    <Text variant="h4" as="h3">How to read the query</Text>
    <ChoiceGrid variant="card" columns={2} ariaLabel="Query mode" bind:value={mode}>
      <ChoiceGrid.Item value="freeze" description="Capture the exact Run IDs now, reading up to 10 pages of results. You review a list that cannot grow.">Freeze the list</ChoiceGrid.Item>
      <ChoiceGrid.Item value="live" description="Let Temporal evaluate the query while it processes. Runs that begin to match later are included.">Evaluate live</ChoiceGrid.Item>
    </ChoiceGrid>
    {#if !prepared}
      <div><Button variant="primary" label="Prepare plan" onclick={() => (preparedFor = `${queryChoice}-${mode}`)} /> <Button variant="secondary" label="Cancel" onclick={() => (reviewing = null)} /></div>
    {:else if 'error' in preparation}
      <Callout variant="warning" title={preparation.error}>
        {#if queryOption.frozen === null}Freezing reads up to 10 pages of results and this query returns more. Nothing was prepared.{:else}Nothing was prepared, so there is nothing to apply.{/if}
        {#snippet action()}
          {#if queryOption.frozen === null}<Button variant="secondary" size="sm" label="Review it live instead" onclick={() => { mode = 'live'; preparedFor = `${queryChoice}-live`; }} />{/if}
        {/snippet}
      </Callout>
    {:else}
      {#key `${queryChoice}-${mode}`}<PlanReview prepare={startPlan} onclose={() => (reviewing = null)} />{/key}
    {/if}
  </section>
{/if}

<style>
  .stack { display: grid; gap: var(--cinder-space-1); justify-items: start; }
  code { font-family: var(--cinder-font-mono); }
  .name { font-weight: 400; overflow-wrap: anywhere; }
  .query { font-size: 0.9em; overflow-wrap: anywhere; }
  .progress { display: grid; gap: var(--cinder-space-1); min-inline-size: 8rem; }
  .counts { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
  .start { display: grid; gap: var(--cinder-space-4); justify-items: start; margin-block-start: var(--cinder-space-6); padding-block-start: var(--cinder-space-5); border-block-start: 1px solid var(--cinder-border-faint); }
  .start > :global(*) { max-inline-size: 100%; }
  .repeat { display: grid; gap: var(--cinder-space-3); max-inline-size: 44rem; }
  .checks { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); }
  .receipts { display: grid; gap: var(--cinder-space-3); }
  .state { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
</style>

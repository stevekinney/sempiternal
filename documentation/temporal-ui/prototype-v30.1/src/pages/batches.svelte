<script lang="ts">
  import StateGate from '../components/state-gate.svelte';
  import FitTable from '../components/fit-table.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import CapabilityReason from '../components/capability-reason.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import ExampleControls from '../components/example-controls.svelte';
  import TypedFilter from '../components/typed-filter.svelte';
  import BatchReceipt, { receiptExample, seedReceipt } from '../components/batch-receipt.svelte';
  import { Badge, Breadcrumbs, Button, Callout, ChoiceGrid, Collapsible, DescriptionList, Input, Link, Meter, PageHeader, Select, Skeleton, Text } from '@lostgradient/cinder';
  import { capabilityCopy, capabilityFromLink, repeatExamples, repeatFromLink, type CapabilityKind } from '../sample-operator';
  import { batchQueries, planErrors, samplePlan, type PlanSample, type Selection } from '../sample-plans';
  import { afterApply, applyAfterLink } from '../operator-state.svelte';
  import { executionsHref, href } from '../links';
  import { batches } from '../sample';
  import { deepLink, prototype } from '../state.svelte';

  applyAfterLink('batches');
  seedReceipt();
  const detailId = $derived(deepLink.parameters.batch ?? (deepLink.parameters.review === 'batch-stop' ? batches.find((item) => item.state === 'Running')?.id : undefined));
  const detail = $derived(batches.find((item) => item.id === detailId));
  const stopping = (id: string) => afterApply.stoppingBatches.includes(id);

  // What `connection.capabilities` reported for starting and stopping. Both flows start from a reviewed plan, so a
  // plan-only host changes nothing here and says nothing.
  let capability = $state<CapabilityKind>(capabilityFromLink(deepLink.parameters.capability));
  const held = $derived(capabilityCopy[capability].blocks && capability !== 'plan-required');

  type Review = 'start-form' | 'start' | 'stop';
  const linked = deepLink.parameters.review;
  let reviewing = $state<Review | null>(linked === 'batch-start' || deepLink.parameters.from === 'executions' ? 'start-form' : linked === 'batch-stop' ? 'stop' : null);

  // The start form. Arriving from Executions the runs are the ones selected there, so there is no query to write.
  const fromExecutions = deepLink.parameters.from === 'executions';
  const selectedCount = Number(deepLink.parameters.count ?? 0) || 12;
  const operations = [
    { value: 'Terminate', label: 'Terminate', verb: 'Terminate', slug: 'terminate', effect: 'Terminates each selected run.' },
    { value: 'Cancel', label: 'Cancel', verb: 'Request cancellation of', slug: 'cancel', effect: 'Requests cancellation of each selected run. Each workflow decides what to do with it.' },
    { value: 'Signal', label: 'Signal', verb: 'Signal', slug: 'signal', effect: 'Sends the signal to each selected run.' },
  ];
  let operation = $state(deepLink.parameters.operation ?? 'Terminate');
  const operationInfo = $derived(operations.find((item) => item.value === operation) ?? operations[0]);
  let query = $state(batchQueries[0].query);
  let signalName = $state('reprice');
  let reason = $state(deepLink.parameters.reason ?? '');
  let mode = $state<'freeze' | 'live'>('freeze');
  /** What `plan.prepare` made its plan from; changing any of it drops back to the form. */
  let preparedFor = $state('');
  const formKey = $derived(`${operation}|${query}|${mode}|${reason}|${signalName}|${jobId}`);
  const prepared = $derived(preparedFor === formKey);
  const preset = $derived(batchQueries.find((item) => item.query === query.trim()));
  // What `plan.prepare` does with the query: a frozen query reads up to ten pages and can fail.
  const preparation = $derived.by((): { error: string } | { selection: Selection } => {
    if (fromExecutions) return { selection: { type: 'exact', count: selectedCount } };
    if (mode === 'live') return { selection: { type: 'live-query', query } };
    const frozen = preset ? preset.frozen : 12;
    if (frozen === null) return { error: planErrors.tooLarge };
    if (frozen === 0) return { error: planErrors.noRuns };
    return { selection: { type: 'frozen-query', count: frozen, query } };
  });
  // The job id names the batch in Temporal. The form suggests one from the operation and the reason, and the person can change it.
  const slug = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40);
  let jobOverride = $state<string | null>(null);
  const suggestedJob = $derived([operationInfo.slug, slug(reason)].filter(Boolean).join('-'));
  const jobId = $derived(jobOverride === null ? suggestedJob : jobOverride);
  const reasonMissing = $derived(!reason.trim());
  const startPlan = (generation: number): PlanSample => ({
    ...samplePlan('batch.start', jobId, {
      generation,
      selection: 'selection' in preparation ? preparation.selection : undefined,
      evidence: [{ label: 'Reason', value: reason.trim() }],
      effects: [operationInfo.effect, 'Each run is handled on its own, so some can succeed while others fail.'],
    }),
    title: `${operationInfo.verb} ${'selection' in preparation && preparation.selection.type !== 'live-query' ? `${preparation.selection.count.toLocaleString('en-US')} ${preparation.selection.count === 1 ? 'run' : 'runs'}` : 'the runs the query matches'}`,
  });
  const running = batches.find((item) => item.state === 'Running');
  const stopPlan = (generation: number) =>
    samplePlan('batch.stop', detail?.id ?? running?.id ?? '', {
      generation,
      evidence: [{ label: 'Handled so far', value: `${detail?.completed ?? 40} of ${detail?.total ?? 60}, ${detail?.failed ?? 1} failed` }, { label: 'Not yet handled', value: String((detail?.total ?? 60) - (detail?.completed ?? 40)) }],
      effects: ['Asks Temporal to stop the job. Runs already handled stay handled, and the runs it has not reached are left as they are.', 'Temporal can take a moment to act, so the job can keep running for a short while after the request is accepted.'],
    });
  const sampleRunIds = (count: number) => Array.from({ length: Math.min(count, 5) }, (_, index) => `order-ord-${String(41 + index).padStart(3, '0')}`);

  function closeReview(applied: boolean) {
    const done = reviewing;
    reviewing = null;
    if (applied && done === 'stop' && detail && !stopping(detail.id)) afterApply.stoppingBatches.push(detail.id);
    if (applied && done === 'start') preparedFor = '';
  }

  const rows = $derived(
    batches.map((item) => ({ ...item, state: stopping(item.id) ? 'Stopping' : item.state, idHref: href('batches', { batch: item.id }), progress: item.completed / item.total })),
  );
  const handledText = (item: { completed: number; total: number }) => `${item.completed.toLocaleString('en-US')} of ${item.total.toLocaleString('en-US')}`;
  const verdict = (item: { state: string; failed: number }) => (item.state === 'Completed' ? (item.failed ? { level: 'high' as const, label: `Finished with ${item.failed} failed` } : { level: 'optimum' as const, label: 'Finished' }) : undefined);
</script>

{#snippet progress(item: Record<string, unknown>)}
  {@const done = verdict(item as { state: string; failed: number })}
  <span class="progress">
    {#if !done}<span class="verdict">{item.state === 'Stopping' ? 'Stopping' : 'Running'}</span>{/if}
    <Meter value={Number(item.progress) * 100} verdict={done} ariaLabel={`${item.id} progress`} />
    <span class="counts">
      <Text variant="caption" as="span">{handledText(item as { completed: number; total: number })} handled</Text>
      {#if item.failed}<Badge size="sm" variant="danger">{item.failed} failed</Badge>{/if}
    </span>
  </span>
{/snippet}

{#snippet detailPlaceholder()}
  <!-- The progress figure, then the details beside the receipt, as the loaded page lays them out. -->
  <div class="state ph ph-state"><Skeleton height="1.75rem" width="40%" /><Skeleton height="0.5rem" width="100%" /><Skeleton height="0.8rem" width="45%" /></div>
  <div class="detail">
    <div class="content ph ph-details">{#each [0, 1, 2, 3, 4] as item (item)}<div class="ph-term"><Skeleton height="0.8rem" width="25%" /><Skeleton height="1.1rem" width="{[45, 70, 85, 35, 60][item]}%" /></div>{/each}</div>
    <aside class="rail"><Skeleton height="1.25rem" width="9rem" /></aside>
  </div>
{/snippet}

{#if !detailId || !detail}
  <PageHeader headingLevel={1} title="Batches" description="Bulk changes to many runs, newest first. Times are UTC.">
    {#snippet actions()}
      {#if prototype.example !== 'empty'}<ReviewOpener variant="primary" size="md" label="Start a batch" active={reviewing === 'start-form' || reviewing === 'start'} activeLabel="Starting a batch" disabled={held} onclick={() => (reviewing = 'start-form')} />{/if}
    {/snippet}
  </PageHeader>

  <CapabilityReason bind:kind={capability} operation="batch.start, batch.stop" lean viaPlan selectable inNotes exampleLabel="Example: what this connection reports for starting and stopping batches" />
  <ExampleControls>
    <Select id="receipt-repeat" size="sm" label="Example: what the receipt store holds for this job" value={receiptExample.repeat} onValueChange={(next: string) => (receiptExample.repeat = repeatFromLink(next))} options={repeatExamples} />
    {#if reviewing === 'start-form' || reviewing === 'start'}
      <Select id="batch-query-example" size="sm" label="Example: the query freezes to" value={preset?.value ?? 'narrow'} onValueChange={(next: string) => (query = batchQueries.find((item) => item.value === next)?.query ?? query)} options={batchQueries.map((item) => ({ value: item.value, label: item.label }))} />
    {/if}
  </ExampleControls>

  {#if reviewing === 'start-form' || reviewing === 'start'}
    <section class="start" aria-labelledby="start-title">
      <Text variant="h3" as="h2" id="start-title">Start a batch</Text>
      <Select id="batch-operation" label="Operation" bind:value={operation} options={operations.map((item) => ({ value: item.value, label: item.label }))} />
      {#if operation === 'Signal'}<Input id="batch-signal" label="Signal name" bind:value={signalName} />{/if}
      {#if fromExecutions}
        <Text as="p"><strong>{selectedCount} runs</strong> selected in Executions. <Link href={href('executions')}>Change the selection</Link></Text>
      {:else}
        <div class="query">
          <Input id="batch-query" label="Runs matching" description="A Visibility query. Add a filter below, or edit the text." bind:value={query} />
          <TypedFilter onadd={(predicate: string) => (query = query.trim() ? `${query.trim()} AND ${predicate}` : predicate)} />
          <Text variant="caption" as="p">{#if preset?.frozen}Matches {preset.frozen} runs.{:else if preset?.frozen === null}Matches more runs than a frozen list can hold.{:else if preset}Matches no runs.{:else}The match count is read when the plan is prepared.{/if} <Link href={executionsHref(query)}>Open the matches in Executions</Link></Text>
        </div>
      {/if}
      <Input id="batch-reason" label="Reason" description="Recorded with the batch in Temporal." required bind:value={reason} />
      <Input id="batch-job" label="Job id" description="Names the batch in Temporal. Suggested from the operation and the reason." value={jobId} onValueChange={(next: string) => (jobOverride = next)} />
      {#if !fromExecutions}
        <div class="mode">
          <Text variant="h4" as="h3">How to read the query</Text>
          <ChoiceGrid variant="card" columns={2} ariaLabel="Query mode" bind:value={mode}>
            <ChoiceGrid.Item value="freeze" description="Capture the exact Run IDs now, reading up to 10 pages of results. You review a list that cannot grow.">Freeze the list</ChoiceGrid.Item>
            <ChoiceGrid.Item value="live" description="Let Temporal evaluate the query while it processes. Runs that begin to match later are included.">Evaluate live</ChoiceGrid.Item>
          </ChoiceGrid>
        </div>
      {/if}
      {#if !prepared}
        <div class="buttons"><Button variant="primary" label="Prepare plan" disabled={reasonMissing} onclick={() => { preparedFor = formKey; reviewing = 'start'; }} /> <Button variant="secondary" label="Cancel" onclick={() => (reviewing = null)} /></div>
        {#if reasonMissing}<Text variant="caption" as="p">Temporal needs a reason to start a batch.</Text>{/if}
      {:else if 'error' in preparation}
        <Callout variant="warning" title={preparation.error}>
          {#if preset?.frozen === null}Freezing reads up to 10 pages of results and this query returns more. Nothing was prepared.{:else}Nothing was prepared, so there is nothing to apply.{/if}
          {#snippet action()}
            {#if preset?.frozen === null}<Button variant="secondary" size="sm" label="Review it live instead" onclick={() => { mode = 'live'; preparedFor = `${operation}|${query}|live|${reason}|${signalName}|${jobId}`; reviewing = 'start'; }} />{/if}
          {/snippet}
        </Callout>
      {/if}
    </section>
    {#if prepared && !('error' in preparation)}
      {#key formKey}
          <PlanReview besideFrom={1100} zone="UTC" destructive={operation === 'Terminate'} prepare={startPlan} onclose={closeReview}>
            {#snippet extra()}
              {#if 'selection' in preparation && preparation.selection.type !== 'live-query'}
                <Collapsible variant="flat" trigger={`Review the ${preparation.selection.count.toLocaleString('en-US')} runs`}>
                  <div class="ids">
                    <ul>{#each sampleRunIds(preparation.selection.count) as id (id)}<li><code>{id}</code></li>{/each}</ul>
                    {#if preparation.selection.count > 5}<Text variant="caption" as="p">and {preparation.selection.count - 5} more. <Link href={executionsHref(preparation.selection.type === 'frozen-query' ? preparation.selection.query : query)}>Open them in Executions</Link></Text>{/if}
                  </div>
                </Collapsible>
              {/if}
              <BatchReceipt {jobId} writeKind="start" />
            {/snippet}
          </PlanReview>
      {/key}
    {/if}
  {/if}

  <StateGate
    noun="batches"
    shape={{ kind: 'table', labels: ['Batch', 'State', 'Progress', 'Started'], rows: rows.length, row: [64, 183], touch: true }}
    empty={{ title: 'No batches yet', description: 'A bulk change to many runs appears here while it runs.', icon: '<path d="M4 7h16M4 12h16M4 17h16" />', actions: [{ label: 'Start a batch', onclick: () => (reviewing = 'start-form') }] }}
  >
    <FitTable touchLinks
      caption="Batches"
      columns={[
        { key: 'id', label: 'Batch', rowHeader: true, custom: true },
        { key: 'state', label: 'State', custom: true },
        { key: 'progress', label: 'Progress', custom: true },
        { key: 'startedAt', label: 'Started' },
      ]}
      {rows}
    >
      {#snippet cell({ row, key, value })}
        {#if key === 'state'}
          <StatusBadge word={String(value)} />
        {:else if key === 'id'}
          <span class="stack"><Link href={String(row.idHref)}><code class="id">{String(value)}</code></Link><span class="muted">{row.operation}</span></span>
        {:else if key === 'progress'}
          {@render progress(row)}
        {/if}
      {/snippet}
    </FitTable>
  </StateGate>
{:else}
  {@const state = stopping(detail.id) ? 'Stopping' : detail.state}
  <PageHeader headingLevel={1} description={`${detail.operation}. Started ${detail.startedAt} UTC${detail.closedAt ? `, closed ${detail.closedAt} UTC` : ''}.`}>
    {#snippet breadcrumbs()}<Breadcrumbs items={[{ label: 'Batches', href: href('batches') }, { label: detail.id }]} />{/snippet}
    {#snippet title()}<code>{detail.id}</code>{/snippet}
    {#snippet status()}<StatusBadge word={state} />{/snippet}
    {#snippet actions()}
      {#if state === 'Running' && prototype.example === 'loaded'}<ReviewOpener label="Stop" ariaLabel={`Review stopping ${detail.id}`} active={reviewing === 'stop'} activeLabel="Stop under review" disabled={held} onclick={() => (reviewing = 'stop')} />{/if}
    {/snippet}
  </PageHeader>

  <StateGate noun={`batch ${detail.id}`} shape={{ kind: 'blocks', spaced: true, blocks: [] }} placeholder={detailPlaceholder} empty={{ title: 'No batch by this ID', description: 'Temporal does not list it.' }}>
  <CapabilityReason bind:kind={capability} operation="batch.stop" lean viaPlan selectable inNotes exampleLabel="Example: what this connection reports for starting and stopping batches" />
  <ExampleControls>
    <Select id="receipt-repeat" size="sm" label="Example: what the receipt store holds for this job" value={receiptExample.repeat} onValueChange={(next: string) => (receiptExample.repeat = repeatFromLink(next))} options={repeatExamples} />
  </ExampleControls>

  {#if reviewing === 'stop'}
    <PlanReview besideFrom={1100} zone="UTC" prepare={stopPlan} onclose={closeReview} outcomes={[{ value: 'finished', label: 'The job finished first', message: planErrors.notRunning }]}>
      {#snippet extra()}<BatchReceipt jobId={detail.id} writeKind="stop" />{/snippet}
    </PlanReview>
  {/if}

  <div class="state">
    <div class="line">
      <span class="figure">{handledText(detail)} handled</span>
      {#if detail.failed}<Badge size="sm" variant="danger">{detail.failed} failed</Badge>{/if}
    </div>
    <Meter value={(detail.completed / detail.total) * 100} verdict={verdict(detail)} ariaLabel={`${detail.id} progress`} />
    {#if state === 'Stopping'}
      <Text as="p"><strong>Asked to stop.</strong> Temporal still reports the job as running, so it has not taken effect yet. It stops handling runs once it applies the request.</Text>
    {/if}
    {#if detail.failed}<Text variant="caption" as="p">Temporal reports how many runs failed, not which.</Text>{/if}
  </div>

  <div class="detail">
    <div class="content">
      <DescriptionList
        stack
        items={[
          { term: 'Operation', definition: detail.operation },
          { term: 'Runs', definition: detail.mode === 'Evaluated live' ? 'Whatever the query matches while it runs' : `${detail.total} runs, frozen at start` },
          { term: 'Query', definition: { type: 'code', value: detail.query }, href: executionsHref(detail.query) },
          { term: 'Started by', definition: { type: 'code', value: detail.startedBy } },
          { term: 'Reason', definition: detail.reason },
        ]}
      />
    </div>
    <aside class="rail" aria-label="Write receipt">
      <Collapsible variant="flat" trigger="Write receipt" open={!reviewing && (receiptExample.repeat === 'accepted' || receiptExample.repeat === 'prepared' || receiptExample.repeat === 'conflict')}>
        <BatchReceipt jobId={detail.id} writeKind={state === 'Running' || state === 'Stopping' ? 'stop' : 'start'} />
      </Collapsible>
    </aside>
  </div>
  </StateGate>
{/if}

<style>
  code { font-family: var(--cinder-font-mono); }
  .id { font-family: var(--cinder-font-mono); font-size: 0.95em; overflow-wrap: anywhere; }
  .muted { color: var(--cinder-text-muted); font-size: 0.9em; }
  .ph { display: grid; gap: var(--cinder-space-3); align-content: start; }
  .ph-state { min-block-size: 66px; }
  .ph-details { min-block-size: 302px; gap: var(--cinder-space-4); }
  .ph-term { display: grid; gap: var(--cinder-space-1); }
  .rail { min-block-size: 36px; }
  @media (min-width: 1100px) { .ph-details { min-block-size: 312px; } }
  .stack { display: grid; gap: var(--cinder-space-1); justify-items: start; }
  .query-text { font-size: 0.9em; overflow-wrap: anywhere; }
  .progress { display: grid; gap: var(--cinder-space-1); min-inline-size: 8rem; }
  .counts { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
  .start { display: grid; gap: var(--cinder-space-4); justify-items: start; padding-block: var(--cinder-space-5); border-block: 1px solid var(--cinder-border-faint); }
  .start > :global(*) { inline-size: min(44rem, 100%); }
  .start > :global(h2), .start > :global(.buttons) { inline-size: auto; }
  .query, .mode { display: grid; gap: var(--cinder-space-3); inline-size: min(44rem, 100%); }
  .buttons { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); }
  .ids { display: grid; gap: var(--cinder-space-2); }
  .ids ul { margin: 0; padding-inline-start: var(--cinder-space-5); display: grid; gap: var(--cinder-space-1); }
  .state { display: grid; gap: var(--cinder-space-2); max-inline-size: 44rem; }
  .line { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; }
  .figure { font-size: var(--cinder-text-lg); font-weight: 600; }
  .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 20rem); gap: var(--cinder-space-7); align-items: start; }
  .content { min-inline-size: 0; }
  /* The list shares its start edge with the heading and the progress above it; Cinder insets it by a card's padding. */
  .content :global(.cinder-description-list) { padding-inline: 0; }
  @media (max-width: 1100px) { .detail { grid-template-columns: minmax(0, 1fr); } }
</style>

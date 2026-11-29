<script lang="ts">
  import StateGate from '../components/state-gate.svelte';
  import FitTable from '../components/fit-table.svelte';
  import CapabilityReason from '../components/capability-reason.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { capabilityCopy, capabilityFromLink, entryFor, type CapabilityKind } from '../sample-operator';
  import { samplePlan } from '../sample-plans';
  import { defaultWindow, fromField, matchingTimes, overlapPolicies, utcStamp } from '../sample-schedules';
  import { afterApply, applyAfterLink } from '../operator-state.svelte';
  import { Breadcrumbs, Button, Callout, DataList, DateRangeField, DescriptionList, Link, Meter, PageHeader, Select, Skeleton, StackedListItem, Text } from '@lostgradient/cinder';
  import { executionsHref, href, runHref, taskQueueHref } from '../links';
  import { scheduleRuns, schedules } from '../sample';
  import { deepLink, prototype } from '../state.svelte';

  applyAfterLink('schedules');
  // The list is the page; a schedule's own page opens from a row. A link names the schedule in the address.
  const selected = $derived(schedules.find((item) => item.id === deepLink.parameters.schedule));
  const visible = $derived(schedules.filter((item) => !afterApply.deletedSchedules.includes(item.id)));
  const deletedNow = $derived(deepLink.parameters.schedule && afterApply.deletedSchedules.includes(deepLink.parameters.schedule) ? deepLink.parameters.schedule : null);

  type Review = 'trigger' | 'pause' | 'resume' | 'delete' | 'backfill-form' | 'backfill';
  const linked = deepLink.parameters.review;
  let reviewing = $state<Review | null>(linked === 'delete' ? 'delete' : linked === 'backfill' ? 'backfill' : linked === 'backfill-form' ? 'backfill-form' : linked === 'trigger' || linked === 'pause' || linked === 'resume' ? linked : null);
  // What `connection.capabilities` reported for the schedule actions. A plan-only host runs Trigger and Pause from a reviewed plan too.
  let capability = $state<CapabilityKind>(capabilityFromLink(deepLink.parameters.capability));
  const held = $derived(capabilityCopy[capability].blocks && capability !== 'plan-required');
  const viaPlan = $derived(capability === 'plan-required');
  const offered = $derived(capability !== 'unsupported');

  // The backfill's inputs: a window and an overlap policy, read before the plan is prepared.
  let windowValue = $state<{ start?: string; end?: string }>({ ...(defaultWindow[deepLink.parameters.schedule ?? ''] ?? defaultWindow['nightly-reconcile']) });
  let overlap = $state(selected?.overlap ?? 'Skip');
  const times = $derived(selected ? matchingTimes(selected.id, fromField(windowValue.start), fromField(windowValue.end)) : []);
  const windowError = $derived(!windowValue.start || !windowValue.end ? 'Choose a start and an end.' : fromField(windowValue.end) < fromField(windowValue.start) ? 'The end is before the start.' : undefined);
  const overlapNote = $derived(overlapPolicies.find((item) => item.value === overlap)?.note ?? '');
  let preparedFor = $state(linked === 'backfill' ? `${windowValue.start}|${windowValue.end}|${overlap}` : '');
  const prepared = $derived(preparedFor === `${windowValue.start}|${windowValue.end}|${overlap}`);

  const runs = $derived(selected ? (scheduleRuns[selected.id] ?? []) : []);
  const failedStreak = $derived.by(() => {
    let count = 0;
    for (const run of runs) {
      if (run.result !== 'Failed') break;
      count += 1;
    }
    return count;
  });
  const backfill = $derived(selected ? afterApply.backfills[selected.id] : undefined);
  const paused = $derived(selected?.state === 'Paused');

  function closeReview(applied: boolean) {
    const done = reviewing;
    reviewing = null;
    if (!applied || !selected) return;
    if (done === 'delete') {
      afterApply.deletedSchedules.push(selected.id);
      history.replaceState(null, '', href('schedules'));
      deepLink.parameters = {};
    } else if (done === 'backfill') afterApply.backfills[selected.id] = { started: 3, total: times.length };
  }
  const deletePlan = (generation: number) => {
    const open = selected?.openRuns ?? 0;
    return samplePlan('schedule.delete', selected?.id ?? '', {
      generation,
      evidence: [
        { label: 'Open runs', value: open ? `${open} started by it` : 'None started by it' },
        { label: 'Next run', value: paused ? 'None, it is paused' : `${selected?.next} UTC` },
      ],
      effects: ['Cannot be undone. Temporal no longer lists the schedule, and its definition is gone.', paused ? 'It is paused, so nothing would have started. Runs it already started keep going.' : 'Stops all future starts. Runs it already started keep going.'],
    });
  };
  const backfillPlan = (generation: number) => {
    const first = times[0];
    const last = times[times.length - 1];
    return samplePlan('schedule.patch', selected?.id ?? '', {
      generation,
      evidence: [
        { label: 'Window', value: `${utcStamp(fromField(windowValue.start), false)} to ${utcStamp(fromField(windowValue.end))}` },
        { label: 'Overlap policy', value: overlap },
        { label: 'Estimated actions', value: String(times.length) },
        { label: 'First estimated', value: first ? utcStamp(first) : 'None' },
        { label: 'Last estimated', value: last ? utcStamp(last) : 'None' },
      ],
      effects: [`Starts the runs the schedule would have started in the window, as if they were due now. Where a run is still open, ${overlap} applies.`],
    });
  };
  const patchKey = (kind: 'trigger' | 'pause' | 'resume') => `schedule.patch:${kind}`;
  const directReview = $derived(reviewing === 'trigger' || reviewing === 'pause' || reviewing === 'resume' ? reviewing : null);
  const stamp = (at: string) => utcStamp(Date.parse(at));
</script>

{#snippet cell(context: { row: Record<string, unknown>; key: string; value: unknown })}
  {#if context.key === 'state' || context.key === 'lastResult'}<StatusBadge word={String(context.value)} />{:else if context.key === 'next' && context.row.state === 'Paused'}<span class="muted">Not while paused</span>{:else}{String(context.value)}{/if}
{/snippet}

{#snippet placeholder()}
  <!-- The state line, then the recent runs beside the details, as the loaded page lays them out. Recent runs hold what a schedule that has run a few times takes; one that has never run is shorter. -->
  <div class="ph ph-state"><Skeleton height="1.5rem" width="60%" /></div>
  <div class="detail">
    <div class="content">
      <div class="ph ph-runs">
        <Skeleton height="1.5rem" width="8rem" />
        {#each [0, 1, 2, 3] as item (item)}<div class="ph-run"><Skeleton height="1rem" width="55%" /><Skeleton height="0.8rem" width="35%" /></div>{/each}
      </div>
    </div>
    <aside class="rail">
      <div class="ph ph-rail">{#each [0, 1, 2, 3, 4, 5] as item (item)}<div class="ph-term"><Skeleton height="0.8rem" width="40%" /><Skeleton height="1.1rem" width="70%" /></div>{/each}</div>
    </aside>
  </div>
{/snippet}

{#if !deepLink.parameters.schedule || (!selected && !deletedNow)}
  <PageHeader headingLevel={1} title="Schedules" description="What starts runs on a calendar. Times are UTC." />
  {#if deepLink.parameters.deleted || afterApply.deletedSchedules.length}
    <Text variant="caption" as="p">Deleted <code>{afterApply.deletedSchedules[afterApply.deletedSchedules.length - 1]}</code>. Temporal no longer lists it, and the runs it started keep going.</Text>
  {/if}
  <StateGate
    noun="schedules"
    shape={{ kind: 'table', labels: ['Schedule', 'When', 'State', 'Last result', 'Next'], rows: schedules.length, row: [37, 163], touch: true }}
    empty={{ title: 'No schedules yet', description: 'A schedule starts a workflow on a calendar or an interval. Create one with the Temporal CLI or an SDK.', icon: '<circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />' }}
  >
    <FitTable touchLinks
      caption="Schedules"
      columns={[
        { key: 'id', label: 'Schedule', rowHeader: true, monospace: true },
        { key: 'short', label: 'When', custom: true },
        { key: 'state', label: 'State', custom: true },
        { key: 'lastResult', label: 'Last result', custom: true },
        { key: 'next', label: 'Next', custom: true },
      ]}
      rows={visible.map((item) => ({ ...item, idHref: href('schedules', { schedule: item.id }) }))}
      {cell}
    />
  </StateGate>
{:else if deletedNow}
  <PageHeader headingLevel={1} title="Schedules" description="What starts runs on a calendar. Times are UTC." />
  <Callout variant="neutral" title={`${deletedNow} was deleted`}>Temporal no longer lists it. Runs it already started keep going. <Link href={href('schedules')}>Back to schedules</Link></Callout>
{:else if selected}
  <PageHeader headingLevel={1} description={`${selected.spec}.`}>
    {#snippet breadcrumbs()}<Breadcrumbs items={[{ label: 'Schedules', href: href('schedules') }, { label: selected.id }]} />{/snippet}
    {#snippet title()}<code>{selected.id}</code>{/snippet}
    {#snippet status()}<StatusBadge word={selected.state} />{/snippet}
    {#snippet actions()}
      {#if offered && prototype.example === 'loaded'}
        <div class="actions" role="group" aria-label={`Actions on ${selected.id}`}>
          {#if viaPlan}
            <ReviewOpener label="Trigger now" active={reviewing === 'trigger'} activeLabel="Trigger under review" onclick={() => (reviewing = 'trigger')} />
            <ReviewOpener label={paused ? 'Resume' : 'Pause'} active={reviewing === 'pause' || reviewing === 'resume'} activeLabel={paused ? 'Resume under review' : 'Pause under review'} onclick={() => (reviewing = paused ? 'resume' : 'pause')} />
          {:else}
            <Button variant="secondary" size="sm" label="Trigger now" disabled={held} />
            <Button variant="secondary" size="sm" label={paused ? 'Resume' : 'Pause'} disabled={held} />
          {/if}
          <ReviewOpener label="Backfill" active={reviewing === 'backfill' || reviewing === 'backfill-form'} activeLabel="Backfill under review" disabled={held} onclick={() => (reviewing = 'backfill-form')} />
          <ReviewOpener label="Delete" ariaLabel={`Review delete of ${selected.id}`} active={reviewing === 'delete'} activeLabel="Delete under review" disabled={held} onclick={() => (reviewing = 'delete')} />
        </div>
      {:else if offered && prototype.example === 'loading'}
        <div class="actions" aria-hidden="true"><Skeleton height="2rem" width="6.5rem" /><Skeleton height="2rem" width="4.5rem" /><Skeleton height="2rem" width="5rem" /><Skeleton height="2rem" width="4.5rem" /></div>
      {/if}
    {/snippet}
  </PageHeader>

  <StateGate noun={`schedule ${selected.id}`} shape={{ kind: 'blocks', spaced: true, blocks: [] }} {placeholder} empty={{ title: 'No schedule by this name', description: 'Temporal does not list it.' }}>
  <CapabilityReason bind:kind={capability} operation="schedule.patch, schedule.delete" lean {viaPlan} planNote="This host runs Trigger now, Pause and Resume only from a reviewed plan, so each opens one." serverSupport={entryFor(capability, 'schedule.patch').serverSupport} selectable inNotes exampleLabel="Example: what this connection reports for schedule actions" />

  {#if directReview}
    {#key directReview}<PlanReview besideFrom={1100} zone="UTC" revealRow destructive={false} prepare={(generation) => samplePlan(patchKey(directReview), selected.id, { generation })} onclose={closeReview} />{/key}
  {:else if reviewing === 'delete'}
    <PlanReview besideFrom={1100} zone="UTC" prepare={deletePlan} onclose={closeReview}>
      {#snippet extra()}
        {#if selected.openRuns}<Text variant="caption" as="p"><Link href={executionsHref(`TemporalScheduledById = '${selected.id}' AND ExecutionStatus = 'Running'`)}>See the {selected.openRuns} open {selected.openRuns === 1 ? 'run' : 'runs'}</Link> before you delete it.</Text>{/if}
      {/snippet}
    </PlanReview>
  {:else if reviewing === 'backfill'}
    {#key `${windowValue.start}|${windowValue.end}|${overlap}`}<PlanReview besideFrom={1100} zone="UTC" destructive={false} prepare={backfillPlan} onclose={closeReview} />{/key}
  {/if}

  {#if reviewing === 'backfill-form' || (reviewing === 'backfill' && prepared)}
    <section class="backfill" aria-labelledby="backfill-title">
      <Text variant="h3" as="h2" id="backfill-title">Backfill</Text>
      <Text variant="caption" as="p">Starts the runs the schedule would have started between two times, as if they were due now.</Text>
      <div class="inputs">
        <DateRangeField id="backfill-window" label="Window, UTC" startLabel="Start" endLabel="End" granularity="minute" presetsVisible={false} bind:value={windowValue} error={windowError} />
        <Select id="backfill-overlap" label="If a run is still open" description={overlapNote} bind:value={overlap} options={overlapPolicies.map((item) => ({ value: item.value, label: item.label }))} />
      </div>
      <Text as="p">{#if windowError}{windowError}{:else if times.length}About {times.length} {times.length === 1 ? 'run' : 'runs'}, from <strong>{utcStamp(times[0])}</strong> to <strong>{utcStamp(times[times.length - 1])}</strong>.{:else}No scheduled time falls in this window.{/if}</Text>
      {#if reviewing === 'backfill-form'}
        <div class="buttons"><Button variant="primary" label="Prepare plan" disabled={!!windowError || !times.length} onclick={() => { preparedFor = `${windowValue.start}|${windowValue.end}|${overlap}`; reviewing = 'backfill'; }} /> <Button variant="secondary" label="Cancel" onclick={() => (reviewing = null)} /></div>
      {/if}
    </section>
  {/if}

  <div class="state">
    {#if backfill}
      <p class="line"><StatusBadge word="Backfill running" tone="accent" /> <span>{backfill.started} of {backfill.total} backfill runs have started. Temporal lists each as it starts.</span></p>
      <Meter value={(backfill.started / backfill.total) * 100} ariaLabel={`Backfill runs started on ${selected.id}`} />
    {/if}
    {#if paused}
      <p class="line">Starts nothing until it is resumed. Last changed {selected.updated} UTC.</p>
    {:else if failedStreak}
      <p class="line"><StatusBadge word="Failing" tone="danger" /> <span>Its last {failedStreak} {failedStreak === 1 ? 'run' : 'runs'} failed. It keeps starting on time; the workflow it starts is what fails.</span></p>
    {:else}
      <p class="line"><span>Next run <strong>{selected.next} UTC</strong>.</span></p>
    {/if}
  </div>

  <div class="detail">
    <div class="content">
      <section class="recent" aria-labelledby="recent-title">
        <Text variant="h4" as="h2" id="recent-title">Recent runs</Text>
        {#if runs.length}
          <DataList items={runs} key={(item: (typeof runs)[number]) => item.id}>
            {#snippet children(item: (typeof runs)[number])}
              <StackedListItem href={runHref({ workflowId: item.workflowId })}>
                {#snippet title()}<code>{item.workflowId}</code>{/snippet}
                {#snippet meta()}<span class="meta"><StatusBadge word={item.result} /><span>{stamp(item.at)}</span></span>{/snippet}
              </StackedListItem>
            {/snippet}
          </DataList>
        {:else}
          <Text variant="caption" as="p">It has not started a run yet.</Text>
        {/if}
      </section>
    </div>
    <aside class="rail" aria-label="Schedule details">
      <DescriptionList
        stack
        items={[
          { term: 'Starts workflow', definition: { type: 'code', value: selected.workflowType } },
          { term: 'On task queue', definition: { type: 'code', value: selected.taskQueue }, href: taskQueueHref(selected.taskQueue) },
          { term: 'Overlap policy', definition: selected.overlap },
          { term: paused ? 'Would run if resumed' : 'Next three', definition: selected.nextText },
          { term: 'Last changed', definition: `${selected.updated} UTC` },
          { term: 'All its runs', definition: 'Open in Executions', href: executionsHref(`TemporalScheduledById = '${selected.id}'`) },
        ]}
      />
    </aside>
  </div>
  </StateGate>
{/if}

<style>
  code { font-family: var(--cinder-font-mono); }
  .muted { color: var(--cinder-text-muted); }
  .ph { display: grid; gap: var(--cinder-space-3); align-content: start; min-inline-size: 0; }
  .ph-state { min-block-size: 24px; }
  .ph-runs { min-block-size: 234px; gap: var(--cinder-space-2); }
  .ph-run { display: grid; gap: var(--cinder-space-1); min-block-size: 44px; align-content: center; }
  .ph-rail { gap: var(--cinder-space-4); min-block-size: 351px; }
  .ph-term { display: grid; gap: var(--cinder-space-1); }
  @media (max-width: 699px) { .ph-state { min-block-size: 64px; } }
  .actions { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); }
  .state { display: grid; gap: var(--cinder-space-2); }
  .line { margin: 0; display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; font-size: var(--cinder-text-lg); }
  .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 18rem); gap: var(--cinder-space-7); align-items: start; }
  .content { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  .recent { display: grid; gap: var(--cinder-space-3); }
  .meta { display: inline-flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
  .backfill { display: grid; gap: var(--cinder-space-4); justify-items: start; padding-block: var(--cinder-space-5); border-block: 1px solid var(--cinder-border-faint); }
  .inputs { display: flex; flex-wrap: wrap; gap: var(--cinder-space-5); align-items: start; max-inline-size: 100%; }
  .buttons { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); }
  @media (max-width: 1100px) { .detail { grid-template-columns: minmax(0, 1fr); } }
</style>

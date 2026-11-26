<script lang="ts">
  import StateGate from '../components/state-gate.svelte';
  import CapabilityReason from '../components/capability-reason.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import { capabilityCopy, capabilityFromLink, entryFor, type CapabilityKind } from '../sample-operator';
  import StatusBadge from '../components/status-badge.svelte';
  import { samplePlan } from '../sample-plans';
  import { Button, DataTable, DescriptionList, Link, PageHeader, Spotlight, Text, Timeline } from '@lostgradient/cinder';
  import { executionsHref, href, runHref, taskQueueHref } from '../links';
  import { scheduleActions, schedules } from '../sample';
  import { deepLink, prototype } from '../state.svelte';

  // A link can name the schedule to open; opening another puts it in the address.
  let openRowId = $state<string | null>(deepLink.parameters.schedule ?? 'nightly-reconcile');
  function openRow(id: string) {
    openRowId = id;
    history.replaceState(null, '', href('schedules', { schedule: id }));
  }
  const selected = $derived(schedules.find((item) => item.id === openRowId));
  /** Deleting and backfilling are reviewed. Opening another schedule closes the review. */
  let reviewing = $state<'delete' | 'backfill' | null>(deepLink.parameters.review === 'delete' || deepLink.parameters.review === 'backfill' ? deepLink.parameters.review : null);
  let seenRow = openRowId;
  $effect(() => {
    if (openRowId === seenRow) return;
    seenRow = openRowId;
    reviewing = null;
  });
  // What `connection.capabilities` reported for the schedule actions. Trigger and Pause send directly, so a
  // plan-only host holds them back; backfill and delete start from a reviewed plan.
  let capability = $state<CapabilityKind>(capabilityFromLink(deepLink.parameters.capability));
  const held = $derived(capabilityCopy[capability].blocks);
  const heldPlan = $derived(held && capability !== 'plan-required');
  const failures = $derived(selected?.lastResult === 'Failed twice' ? 2 : 0);
</script>

<PageHeader headingLevel={1} title="Schedules" description="Examples">
  {#snippet actions()}{#if prototype.example !== 'empty'}<Button variant="primary" size="sm" label="New schedule" />{/if}{/snippet}
</PageHeader>

{#snippet cell(context: { row: Record<string, string>; column: { key: string }; value: unknown })}
  {#if context.column.key === 'state' || context.column.key === 'lastResult'}
    <StatusBadge word={String(context.value)} />
  {:else}
    {String(context.value)}
  {/if}
{/snippet}
<StateGate
  noun="schedules"
  shape={{ kind: 'table', labels: ['Schedule', 'When', 'State', 'Last action', 'Next'], rows: schedules.length, row: [37, 140] }}
  empty={{ title: 'No schedules yet', description: 'A schedule starts a workflow on a calendar or an interval.', icon: '<circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" />', actions: [{ label: 'New schedule' }] }}
>
<div class="schedule-list" data-reviewing={reviewing ? '' : undefined}>
<DataTable
  caption="Schedules"
  columns={[
    { key: 'id', label: 'Schedule', rowHeader: true, monospace: true },
    { key: 'spec', label: 'When', truncate: true },
    { key: 'state', label: 'State' },
    { key: 'lastResult', label: 'Last action' },
    { key: 'next', label: 'Next' },
  ]}
  rows={schedules}
  {cell}
  {openRowId}
  onRowOpen={(row: { id: string }) => openRow(row.id)}
  fit
  stackBelow={reviewing ? '400px' : '640px'}
/>
</div>
</StateGate>

{#if selected && prototype.example === 'loaded'}
  <section class="schedule" aria-labelledby="schedule-title">
    <header class="head">
      <div class="title">
        <h2 id="schedule-title"><code>{selected.id}</code></h2>
        <StatusBadge word={selected.state} />
      </div>
      <div class="actions" role="group" aria-label={`Actions on ${selected.id}`}>
        <Button variant="secondary" size="sm" label="Trigger now" disabled={held} />
        <Button variant="secondary" size="sm" label={selected.state === 'Paused' ? 'Resume' : 'Pause'} disabled={held} />
        <ReviewOpener label="Review backfill" active={reviewing === 'backfill'} activeLabel="Backfill under review" disabled={heldPlan} onclick={() => (reviewing = 'backfill')} />
        <ReviewOpener label="Review delete" active={reviewing === 'delete'} activeLabel="Delete under review" disabled={heldPlan} onclick={() => (reviewing = 'delete')} />
      </div>
    </header>

    <CapabilityReason bind:kind={capability} operation="schedule.patch, schedule.delete" serverSupport={entryFor(capability, 'schedule.patch').serverSupport} selectable exampleLabel="Example: what this connection reports for schedule actions" />

    {#if reviewing === 'delete'}
      <PlanReview prepare={(generation) => samplePlan('schedule.delete', selected.id, { generation })} onclose={() => (reviewing = null)} />
    {:else if reviewing === 'backfill'}
      <PlanReview prepare={(generation) => samplePlan('schedule.patch', selected.id, { generation })} onclose={() => (reviewing = null)} />
    {/if}

    <div class="detail">
      <div class="content">
        {#if failures}
          <div class="focal">
            <Spotlight value={`Its last ${failures} runs failed`} status="danger" statusLabel="Failing" />
            <Text variant="caption">It keeps starting on time; the workflow it starts is what fails. Next run {selected.next.toLowerCase()}.</Text>
          </div>
        {:else}
          <div class="focal">
            <Spotlight value={selected.state === 'Paused' ? 'Paused' : `Next run ${selected.next.toLowerCase()}`} status={selected.state === 'Paused' ? 'warning' : 'online'} statusLabel={selected.state} />
            <Text variant="caption">{selected.spec}</Text>
          </div>
        {/if}

        <div class="recent">
          <Text variant="h4" as="h3">Recent runs it started</Text>
          <Timeline label="Recent runs" variant="rail" entries={scheduleActions.map((item) => ({ id: item.id, datetime: item.at, timestamp: item.time, title: 'Started', tone: item.tone === 'danger' ? ('error' as const) : item.tone }))}>
            {#snippet children(entry)}
              {@const action = scheduleActions.find((item) => item.id === entry.id)}
              {#if action}
                <span class="line"><Link href={runHref({ workflowId: action.workflowId })}><code>{action.workflowId}</code></Link><StatusBadge word={action.result} /></span>
              {/if}
            {/snippet}
          </Timeline>
        </div>
      </div>
      <aside class="rail" aria-label="Schedule details">
        <DescriptionList
          stack
          items={[
            { term: 'When', definition: selected.spec },
            { term: 'Calendar', definition: { type: 'code', value: selected.calendar } },
            { term: 'Starts workflow', definition: { type: 'code', value: selected.workflowType } },
            { term: 'On task queue', definition: { type: 'code', value: selected.taskQueue }, href: taskQueueHref(selected.taskQueue) },
            { term: 'Runs it started', definition: 'Every one, in Executions', href: executionsHref(`TemporalScheduledById = '${selected.id}'`) },
            { term: 'If the last run is still open', definition: 'Skip this one' },
            { term: 'Next three', definition: 'Nov 21, Nov 22, Nov 23 at 02:00 UTC' },
          ]}
        />
      </aside>
    </div>
  </section>
{/if}

<style>
  /* While a review is open beside the list the table keeps its columns and drops the two least needed. */
  @media (min-width: 900px) {
    .schedule-list[data-reviewing] :global(:is(th, td):nth-child(2)), .schedule-list[data-reviewing] :global(:is(th, td):nth-child(4)) { display: none; }
  }
  /* The open schedule is the one under review: Cinder's open-row tint is 8%, too faint beside a review, so the same
     strengthened tint the other review tables use marks it. Cinder has no leading accent for it. */
  .schedule-list[data-reviewing] :global(.cinder-table__row[data-cinder-open]), .schedule-list[data-reviewing] :global(.cinder-table__row[data-cinder-open]:hover) { background: color-mix(in oklch, var(--cinder-accent-solid), transparent 82%); }
  /* A Spotlight's caveat is drawn as a caution; plain context sits under it as a caption instead. */
  .focal { display: grid; gap: var(--cinder-space-2); }
  .schedule { display: grid; gap: var(--cinder-space-5); margin-block-start: var(--cinder-space-7); }
  .head { display: flex; flex-wrap: wrap; gap: var(--cinder-space-4); align-items: center; justify-content: space-between; padding-block-end: var(--cinder-space-4); border-block-end: 1px solid var(--cinder-border-faint); }
  .title { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; }
  h2 { margin: 0; font-size: var(--cinder-font-size-xl, 1.25rem); font-weight: 600; }
  code { font-family: var(--cinder-font-mono); }
  .detail { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 16rem); gap: var(--cinder-space-7); align-items: start; }
  .content { display: grid; gap: var(--cinder-space-6); min-inline-size: 0; }
  .recent { display: grid; gap: var(--cinder-space-3); }
  .line { display: inline-flex; flex-wrap: wrap; gap: var(--cinder-space-2); align-items: center; }
  @media (max-width: 1100px) { .detail { grid-template-columns: minmax(0, 1fr); } }
  .actions { display: flex; flex-wrap: wrap; gap: var(--cinder-space-2); }
</style>

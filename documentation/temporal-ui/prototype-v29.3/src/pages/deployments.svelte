<script lang="ts">
  import FitTable from '../components/fit-table.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import { Badge, Button, Link, Meter, PageHeader, Section, Slider, Steps, Text } from '@lostgradient/cinder';
  import CapabilityReason from '../components/capability-reason.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import { capabilityCopy, capabilityFromLink, entryFor, type CapabilityKind } from '../sample-operator';
  import { samplePlan } from '../sample-plans';
  import { deploymentVersions } from '../sample';
  import { executionsHref, taskQueueHref } from '../links';
  import { deepLink } from '../state.svelte';

  const pinnedQuery = (build: string) => `TemporalWorkerDeploymentVersion = 'orders:${build}' AND ExecutionStatus = 'Running'`;

  /** Deleting the deployment or one of its builds is reviewed first. */
  let reviewing = $state<{ kind: 'deployment' | 'version'; build: string } | null>(
    deepLink.parameters.review === 'deployment' ? { kind: 'deployment', build: '' } : deepLink.parameters.review?.startsWith('version:') && deploymentVersions.some((item) => item.build === deepLink.parameters.review?.slice('version:'.length)) ? { kind: 'version', build: deepLink.parameters.review.slice('version:'.length) } : null,
  );

  // `connection.capabilities` for the ramp and for deleting. Setting the ramp sends directly; a delete starts from a reviewed plan.
  let capability = $state<CapabilityKind>(capabilityFromLink(deepLink.parameters.capability));
  const held = $derived(capabilityCopy[capability].blocks);
  const heldPlan = $derived(held && capability !== 'plan-required');

  let ramp = $state(25);
  const steps = [
    { id: 'create', label: 'Create version', description: '2026.11.20 registered' },
    { id: 'ramp', label: 'Ramp', description: 'Send a share of new runs to it' },
    { id: 'watch', label: 'Watch', description: 'Failures and backlog on the new build' },
    { id: 'promote', label: 'Promote', description: 'Make it current' },
    { id: 'drain', label: 'Drain', description: 'Wait for pinned runs on old builds' },
    { id: 'retire', label: 'Retire', description: 'Delete drained versions' },
  ];
</script>

<PageHeader headingLevel={1} title="orders" description="Worker deployment. Examples.">
  {#snippet actions()}<ReviewOpener label="Review deleting the deployment" active={reviewing?.kind === 'deployment'} activeLabel="Deletion under review" disabled={heldPlan} onclick={() => (reviewing = { kind: 'deployment', build: '' })} />{/snippet}
</PageHeader>

<CapabilityReason bind:kind={capability} operation="deployment.set-ramping, deployment.delete, deployment.delete-version" selectable exampleLabel="Example: what this connection reports for deployment changes" />

{#if reviewing?.kind === 'deployment'}
  <PlanReview prepare={(generation) => samplePlan('deployment.delete', 'orders', { generation })} onclose={() => (reviewing = null)} />
{/if}

<Text>Its workers poll the <Link href={taskQueueHref('orders')}><code>orders</code></Link> and <Link href={taskQueueHref('lab')}><code>lab</code></Link> task queues.</Text>

<Section title="Rollout" level={2}>
  <Steps {steps} currentStep={1} variant="stepper" label="Rollout of 2026.11.20" />
</Section>

<Section title="Ramp 2026.11.20" level={2} description="New runs on the orders task queues go to the ramping version at this share.">
  <div class="ramp">
    <Slider id="ramp" disabled={held} label="Share of new runs" unit="%" min={0} max={100} step={5} value={ramp} onValueChange={(next: number) => (ramp = next)} />
    <div class="row">
      <Button variant="primary" label={`Set ramp to ${ramp}%`} disabled={held} />
      <Text variant="caption" as="span">Uses the conflict token from the last read; a stale token is rejected, not overwritten</Text>
    </div>
  </div>
</Section>

<Section title="Versions" level={2}>
  <FitTable
    caption="Versions"
    columns={[
      { key: 'build', label: 'Build', rowHeader: true, monospace: true },
      { key: 'status', label: 'Status', custom: true },
      { key: 'share', label: 'Share of new runs', custom: true },
      { key: 'drainage', label: 'Runs still on it', custom: true },
      { key: 'created', label: 'Created' },
      { key: 'actions', label: 'Actions', custom: true },
    ]}
    rows={deploymentVersions.map((item) => ({ ...item, id: item.build }))}
    linkedId={deepLink.parameters.build}
    reviewId={reviewing?.kind === 'version' ? reviewing.build : null}
  >
    {#snippet cell({ row, key, value })}
      {#if key === 'status'}
        <StatusBadge word={String(value)} />
      {:else if key === 'share'}
        <span class="share"><Meter value={parseInt(String(value), 10)} ariaLabel={`Share of new runs on ${row.build}`} /><Text variant="caption" as="span">{String(value)}</Text></span>
      {:else if key === 'actions'}
        {#if row.status === 'Drained'}
          <ReviewOpener label="Review delete" ariaLabel={`Review delete of ${row.build}`} active={reviewing?.kind === 'version' && reviewing.build === row.build} disabled={heldPlan} onclick={() => (reviewing = { kind: 'version', build: String(row.build) })} />
        {:else}
          <span class="muted">Not drained</span>
        {/if}
      {:else if String(value).includes('pinned')}
        <Link href={executionsHref(pinnedQuery(String(row.build)))}><Badge size="sm" variant="warning">{String(value)}</Badge></Link>
      {:else if String(value).startsWith('Drained')}
        <span class="muted">None, {String(value).replace(/^Drained/, 'drained')}</span>
      {:else}
        <span class="muted">Takes new runs</span>
      {/if}
    {/snippet}
  </FitTable>
</Section>

{#if reviewing?.kind === 'version'}
  {#key reviewing.build}<PlanReview prepare={(generation) => samplePlan('deployment.delete-version', reviewing?.build ?? '', { generation })} onclose={() => (reviewing = null)} />{/key}
{/if}

<Text variant="caption">Pinned runs come from a Visibility query on the version, so the count can lag the server by a few seconds. A version can be retired only once that query returns nothing.</Text>


<style>
  .ramp { display: grid; gap: var(--cinder-space-4); max-inline-size: 32rem; }
  .share { display: grid; grid-template-columns: minmax(3rem, 6rem) auto; gap: var(--cinder-space-2); align-items: center; }
  .muted { color: var(--cinder-text-muted); }
  code { font-family: var(--cinder-font-mono); }
  .row { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; }
</style>

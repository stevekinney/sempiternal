<script lang="ts">
  // One version of one worker deployment: where its rollout stands, the evidence for finishing it, and its builds.
  // The address names the deployment and the build (`deployment`, `build`); the page reads both.
  import FitTable from '../components/fit-table.svelte';
  import StatusBadge from '../components/status-badge.svelte';
  import StateGate from '../components/state-gate.svelte';
  import ExampleControls from '../components/example-controls.svelte';
  import { Badge, Breadcrumbs, Button, Callout, Link, Meter, PageHeader, Section, Select, Slider, Steps, Text } from '@lostgradient/cinder';
  import CapabilityReason from '../components/capability-reason.svelte';
  import PlanReview from '../components/plan-review.svelte';
  import ReviewOpener from '../components/review-opener.svelte';
  import { capabilityCopy, capabilityFromLink, type CapabilityKind } from '../sample-operator';
  import { samplePlan } from '../sample-plans';
  import { billingVersions, deploymentVersions, versionWatch } from '../sample';
  import { executionsHref, href, taskQueueHref } from '../links';
  import { statsFor } from '../sample-queues';
  import { deepLink, prototype } from '../state.svelte';

  const name = deepLink.parameters.deployment ?? 'orders';
  const allVersions = name === 'billing' ? billingVersions : deploymentVersions;
  // Example: a deployment with no versions left, which is the only one that can be deleted.
  let emptied = $state(deepLink.parameters.versions === 'none');
  const versions = $derived(emptied ? [] : allVersions);
  const focus = $derived(allVersions.find((item) => item.build === deepLink.parameters.build) ?? allVersions.find((item) => item.status === 'Ramping') ?? allVersions[0]);
  const pinnedQuery = (build: string) => `TemporalWorkerDeploymentVersion = '${name}:${build}' AND ExecutionStatus = 'Running'`;
  const failedQuery = (build: string) => `TemporalWorkerDeploymentVersion = '${name}:${build}' AND ExecutionStatus = 'Failed'`;

  /** Deleting the deployment or one of its builds is reviewed first. */
  let reviewing = $state<{ kind: 'deployment' | 'version'; build: string } | null>(
    deepLink.parameters.review === 'deployment' && deepLink.parameters.versions === 'none' ? { kind: 'deployment', build: '' } : deepLink.parameters.review?.startsWith('version:') && deploymentVersions.some((item) => item.build === deepLink.parameters.review?.slice('version:'.length)) ? { kind: 'version', build: deepLink.parameters.review.slice('version:'.length) } : null,
  );
  const target = $derived(reviewing?.kind === 'version' ? allVersions.find((item) => item.build === reviewing?.build) : undefined);
  /** A review opens only for a build that is drained: a link cannot open one for a build that still has pinned runs. */
  const deletable = $derived(target?.status === 'Drained');
  const blocked = $derived(reviewing?.kind === 'version' && target && !deletable ? target : null);

  // `connection.capabilities` for the ramp and for deleting. Setting the ramp sends directly and has no plan; a delete starts from a reviewed plan.
  let capability = $state<CapabilityKind>(capabilityFromLink(deepLink.parameters.capability));
  const held = $derived(capabilityCopy[capability].blocks && capability !== 'plan-required');
  const heldPlan = $derived(held);

  // The ramp: the value the server holds, the value on the slider, and what the last write got.
  let serverRamp = $state(parseInt(focus?.share ?? '0', 10));
  let ramp = $state(serverRamp);
  let rampWrite = $state<'idle' | 'sent' | 'stale' | 'managed'>(deepLink.parameters.ramp === 'stale' ? 'stale' : deepLink.parameters.ramp === 'managed' ? 'managed' : 'idle');
  let rampExample = $state<'normal' | 'stale' | 'managed'>(rampWrite === 'stale' ? 'stale' : rampWrite === 'managed' ? 'managed' : 'normal');
  function setRamp() {
    if (rampExample === 'stale') rampWrite = 'stale';
    else if (rampExample === 'managed') rampWrite = 'managed';
    else {
      serverRamp = ramp;
      rampWrite = 'sent';
    }
  }
  const ramping = $derived(focus?.status === 'Ramping');

  // The stepper reads the build's own state: where the rollout of this build has got to.
  const position = $derived({ Ramping: 2, Current: 4, Draining: 4, Drained: 5 }[focus?.status ?? 'Ramping'] ?? 0);
  const steps = $derived([
    { id: 'create', label: 'Create version', description: `${focus?.build} registered` },
    { id: 'ramp', label: 'Ramp', description: 'Send a share of new runs to it' },
    { id: 'watch', label: 'Watch', description: 'Failures and backlog on the build' },
    { id: 'promote', label: 'Promote', description: 'Make it current. Not available here' },
    { id: 'drain', label: 'Drain', description: 'Wait for pinned runs on old builds' },
    { id: 'retire', label: 'Retire', description: 'Delete drained versions' },
  ]);
  const watch = $derived(versionWatch[focus?.build ?? ''] ?? { running: 0, failed: 0 });
  const remaining = $derived(versions.length);
  const drainText = (build: string) => {
    const row = allVersions.find((item) => item.build === build);
    return row?.drainage.startsWith('Drained') ? row.drainage.replace(/^Drained/, 'Drained') : (row?.drainage ?? '');
  };
  const rows = $derived(versions.map((item) => ({ ...item, id: item.build, buildHref: href('deployments', { deployment: name, build: item.build }) })));
</script>

<PageHeader headingLevel={1} title={name}>
  {#snippet breadcrumbs()}<Breadcrumbs items={[{ label: 'Deployments', href: href('deployment-list') }, { label: name }]} />{/snippet}
  {#snippet description()}Worker deployment{#if !emptied}. Version <code>{focus?.build}</code>{/if}{/snippet}
</PageHeader>

<ExampleControls>
  <Select id="ramp-example" size="sm" label="Example: what setting the ramp gets" value={rampExample} onValueChange={(next: string) => { rampExample = next as typeof rampExample; rampWrite = 'idle'; }} options={[{ value: 'normal', label: 'It is set' }, { value: 'stale', label: 'The conflict token is stale' }, { value: 'managed', label: 'Another identity manages it' }]} />
  <Select id="versions-example" size="sm" label="Example: the deployment has" value={emptied ? 'none' : 'some'} onValueChange={(next: string) => (emptied = next === 'none')} options={[{ value: 'some', label: 'Its versions' }, { value: 'none', label: 'No versions left' }]} />
</ExampleControls>

<StateGate
  noun={`${name} deployment`}
  shape={{ kind: 'blocks', spaced: true, blocks: [{ height: [150, 220, 150], lines: 2, as: 'card' }, { height: [270, 370, 270], lines: 3, as: 'card' }, { height: [570, 1082, 649], lines: 4, as: 'card' }] }}
  empty={{ title: 'No deployment by this name', description: 'A deployment appears once a versioned worker polls this namespace.', icon: '<rect x="4" y="5" width="16" height="6" rx="1" /><rect x="4" y="13" width="16" height="6" rx="1" />' }}
>
  <div class="page">
    {#if name === 'billing'}
      <Text>Its workers poll the <Link href={taskQueueHref('billing')}><code>billing</code></Link> task queue.</Text>
    {:else}
      <Text>Its workers poll the <Link href={taskQueueHref('orders')}><code>orders</code></Link> and <Link href={taskQueueHref('lab')}><code>lab</code></Link> task queues.</Text>
    {/if}

    {#if blocked}
      <Callout variant="neutral" title={`Version ${blocked.build} cannot be deleted yet`}>
        {blocked.drainage.includes('pinned') ? `${blocked.drainage}. A version can be retired only once none remain.` : 'It still takes new runs.'}
        {#if blocked.drainage.includes('pinned')}<Link href={executionsHref(pinnedQuery(blocked.build))}>See the pinned runs</Link>{/if}
      </Callout>
    {/if}

    {#if !emptied}
    <Section title="Rollout" level={2}>
      <Steps {steps} currentStep={position} variant="stepper" label={`Rollout of ${focus?.build}`} />
    </Section>

    {#if ramping}
      <Section title={`Watch ${focus?.build}`} level={2} description="What the runs pinned to this build are doing, from Visibility.">
        <ul class="watch">
          <li><Link href={executionsHref(pinnedQuery(focus.build))}>{watch.running} running runs</Link> pinned to it</li>
          <li><Link href={executionsHref(failedQuery(focus.build))}>{watch.failed} failed runs</Link> pinned to it</li>
          <li>{statsFor('orders', 'activity').backlog?.toLocaleString('en-US')} tasks waiting on <Link href={taskQueueHref('orders', { taskType: 'activity' })}><code>orders</code></Link>, Activity</li>
        </ul>
      </Section>

      <Section title="Ramp" level={2} description="New runs on the orders task queues go to this build at this share.">
        <div class="ramp">
          <Slider id="ramp" disabled={held} label="Share of new runs" min={0} max={100} step={5} displayValue={(value: number) => `${value}%`} value={ramp} onValueChange={(next: number) => { ramp = next; rampWrite = 'idle'; }} />
          <div class="row">
            <Button variant="primary" label={ramp === serverRamp ? 'Set ramp' : `Set ramp to ${ramp}%`} disabled={held || ramp === serverRamp} onclick={setRamp} />
            <Text variant="caption" as="span">Now {serverRamp}%</Text>
          </div>
          {#if rampWrite === 'stale'}
            <Text as="p">Someone else changed the ramp. Read it again before setting it. <code class="error-code">CONFLICT</code></Text>
          {:else if rampWrite === 'managed'}
            <Text as="p">Another identity manages this deployment, so its ramp is set there. <code class="error-code">FORBIDDEN</code></Text>
          {:else if rampWrite === 'sent'}
            <Text as="p">Ramp set to {serverRamp}%.</Text>
          {/if}
          <CapabilityReason bind:kind={capability} operation="deployment.set-ramping" lean selectable inNotes exampleLabel="Example: what this connection reports for deployment changes" />
        </div>
      </Section>
    {:else}
      <CapabilityReason bind:kind={capability} operation="deployment.delete-version" lean selectable inNotes exampleLabel="Example: what this connection reports for deployment changes" />
    {/if}
    {:else}
      <CapabilityReason bind:kind={capability} operation="deployment.delete" lean selectable inNotes exampleLabel="Example: what this connection reports for deployment changes" />
    {/if}

    <Section title="Versions" level={2}>
      {#if rows.length}
        <div class="stack">
        <FitTable touchLinks
          caption="Versions"
          columns={[
            { key: 'build', label: 'Build', rowHeader: true, monospace: true },
            { key: 'status', label: 'Status', custom: true },
            { key: 'traffic', label: 'Traffic', custom: true },
            { key: 'created', label: 'Created' },
            { key: 'actions', label: 'Actions', custom: true },
          ]}
          {rows}
          linkedId={blocked ? undefined : focus?.build}
          reviewId={reviewing?.kind === 'version' && deletable ? reviewing.build : null}
        >
          {#snippet cell({ row, key })}
            {#if key === 'status'}
              <StatusBadge word={String(row.status)} />
            {:else if key === 'traffic'}
              {#if row.status === 'Ramping' || row.status === 'Current'}
                <span class="share"><Meter value={parseInt(String(row.share), 10)} ariaLabel={`Share of new runs on ${row.build}`} /><Text variant="caption" as="span">{row.share}</Text></span>
              {:else if String(row.drainage).includes('pinned')}
                <Link class="pinned" href={executionsHref(pinnedQuery(String(row.build)))}><Badge size="sm" variant="warning">{row.drainage}</Badge></Link>
              {:else}
                <span class="muted">No new runs, {drainText(String(row.build)).replace(/^Drained/, 'drained')}</span>
              {/if}
            {:else if key === 'actions'}
              {#if row.status === 'Drained'}
                <ReviewOpener label="Delete" ariaLabel={`Review delete of ${row.build}`} active={reviewing?.kind === 'version' && reviewing.build === row.build} activeLabel="Delete under review" disabled={heldPlan} onclick={() => (reviewing = { kind: 'version', build: String(row.build) })} />
              {/if}
            {/if}
          {/snippet}
        </FitTable>
        <Text variant="caption" as="p">Only a drained version can be deleted. Pinned counts come from Visibility and can lag the server by a few seconds.</Text>
        </div>
      {:else}
        <Text as="p">This deployment has no versions.</Text>
      {/if}
    </Section>


    <Section title="Delete deployment" level={2}>
      <div class="row">
        <ReviewOpener label="Delete deployment" ariaLabel={`Review deleting the ${name} deployment`} active={reviewing?.kind === 'deployment'} activeLabel="Deletion under review" disabled={heldPlan || remaining > 0} onclick={() => (reviewing = { kind: 'deployment', build: '' })} />
        <Text variant="caption" as="span">{remaining > 0 ? `Delete every version first. ${remaining} ${remaining === 1 ? 'remains' : 'remain'}.` : 'It has no versions left, so nothing is serving.'}</Text>
      </div>
    </Section>
  </div>
</StateGate>

{#if reviewing?.kind === 'deployment' && remaining === 0}
  <PlanReview besideFrom={1100} zone="UTC" prepare={(generation) => samplePlan('deployment.delete', name, { generation, evidence: [{ label: 'Versions', value: 'None. Nothing is serving' }], effects: ['Cannot be undone. Removes the deployment and its routing.', 'It has no versions, so no new run is routed to it and none is pinned.'] })} onclose={() => (reviewing = null)} />
{:else if reviewing?.kind === 'version' && deletable}
  {#key reviewing.build}<PlanReview besideFrom={1100} zone="UTC" revealRow prepare={(generation) => samplePlan('deployment.delete-version', reviewing?.build ?? '', { generation, evidence: [{ label: 'Drainage', value: drainText(reviewing?.build ?? '') }], effects: [`Removes build ${reviewing?.build} from the deployment. It is drained, so no run is pinned to it.`] })} onclose={() => (reviewing = null)} />{/key}
{/if}

<style>
  .page { display: grid; gap: var(--cinder-space-6); }
  .stack { display: grid; gap: var(--cinder-space-5); }
  .ramp { display: grid; gap: var(--cinder-space-4); max-inline-size: 32rem; }
  .watch { margin: 0; padding-inline-start: var(--cinder-space-5); display: grid; gap: var(--cinder-space-2); }
  .share { display: grid; grid-template-columns: minmax(3rem, 6rem) auto; gap: var(--cinder-space-2); align-items: center; }
  .muted { color: var(--cinder-text-muted); }
  code { font-family: var(--cinder-font-mono); }
  .row { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; }
  @media (pointer: coarse) { :global(a.pinned) { display: inline-flex; align-items: center; min-block-size: 44px; } }
</style>

<script lang="ts">
  // `worker-fleet.prepare` then `worker-fleet.apply`: set a desired replica count, review the signed plan in the
  // same kind of drawer every plan review uses, apply it with its digest. It changes infrastructure the host owns,
  // outside Temporal, and says so once, on the apply control. A fleet has no direct command and its own failures,
  // so the drawer is Cinder's Drawer with the plan review's layout, not a reuse of the PlanReview component.
  import { Button, Callout, Collapsible, CopyButton, Drawer, InlineConfirm, Link, NumberInput, Select, Steps, Text } from '@lostgradient/cinder';
  import ExampleControls from './example-controls.svelte';
  import { reviewPanel } from './plan-review.svelte';
  import { baseTime, fleetFor, fleetOutcomes } from '../sample-capacity';
  import { href } from '../links';
  import { deepLink } from '../state.svelte';

  let { queue, installed }: { queue: string; installed: boolean } = $props();

  const lifetime = 5 * 60 * 1000;
  const fleet = $derived(fleetFor(queue));
  let desired = $state<number | null>(null);
  const target = $derived(desired ?? fleet.replicas);
  let outcome = $state(fleetOutcomes.some((item) => item.value === deepLink.parameters.fleet) ? (deepLink.parameters.fleet as string) : 'applies');
  type Stage = 'edit' | 'preparing' | 'review' | 'applying' | 'applied' | 'failed' | 'refused';
  let stage = $state<Stage>('edit');
  let progress = $state(0);
  let failure = $state<{ title: string; code: string; sent: boolean; again: string; stoppedAt: number } | null>(null);
  let plan = $state<{ replicas: number; observed: typeof fleet; preparedAt: number; digest: string; signature: string } | null>(null);
  let generation = $state(0);
  let open = $state(false);
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (callback: () => void, delay: number) => timers.push(setTimeout(callback, delay));
  $effect(() => () => timers.forEach(clearTimeout));

  // The same drawer rules as the plan review: beside the page from 1100px, a modal panel below, a sheet on a phone.
  let phone = $state(false);
  let overlay = $state(false);
  let medium = $state(false);
  $effect(() => {
    const narrow = matchMedia('(max-width: 899px)');
    const wide = matchMedia('(max-width: 1279px)');
    const roomy = matchMedia('(max-width: 1099px)');
    const sync = () => {
      phone = narrow.matches;
      medium = wide.matches;
      overlay = roomy.matches;
    };
    sync();
    for (const query of [narrow, wide, roomy]) query.addEventListener('change', sync);
    return () => {
      for (const query of [narrow, wide, roomy]) query.removeEventListener('change', sync);
    };
  });
  $effect(() => {
    reviewPanel.open = open && !phone && !overlay;
    return () => (reviewPanel.open = false);
  });
  $effect(() => {
    if (!open && (stage === 'review' || stage === 'applying' || stage === 'applied' || stage === 'failed') && plan) {
      // Closing the review before it is applied drops the plan; a finished one stays on the page as its result.
      if (stage === 'review' || stage === 'failed') reset();
      else if (stage === 'applied') reset();
    }
  });

  const error = $derived(desired === null ? undefined : !Number.isInteger(desired) || desired < 0 || desired > 10_000 ? 'Use a whole number from 0 to 10,000.' : undefined);
  const satisfied = $derived(plan !== null && plan.replicas === plan.observed.replicas);
  // A plan's digest and signature are 64 hexadecimal characters; these are examples, not computed.
  const hex = (seed: number) => Array.from({ length: 64 }, (_, index) => '0123456789abcdef'[(seed * (index + 7) + index * index) % 16]).join('');
  const short = (value: string) => `${value.slice(0, 10)}…${value.slice(-8)}`;
  const two = (value: number) => String(value).padStart(2, '0');
  const utcClock = (milliseconds: number) => {
    const date = new Date(milliseconds);
    return `${two(date.getUTCHours())}:${two(date.getUTCMinutes())}:${two(date.getUTCSeconds())}`;
  };

  function prepare() {
    if (error) return;
    stage = 'preparing';
    failure = null;
    later(() => {
      if (outcome === 'forbidden' || outcome === 'unavailable') {
        stage = 'refused';
        return;
      }
      generation += 1;
      plan = { replicas: target, observed: fleet, preparedAt: baseTime + generation * 61_000, digest: hex(target + generation), signature: hex(target * 3 + generation + 5) };
      stage = 'review';
      open = true;
    }, 400);
  }

  const checks = $derived([
    { id: 'signature', label: 'Signature and digest verified' },
    { id: 'expiry', label: 'Plan not expired' },
    { id: 'revision', label: 'Fleet revision compared with the plan' },
    { id: 'authorize', label: 'Authorization checked again' },
    { id: 'dispatch', label: 'Sent to the fleet host' },
    { id: 'accepted', label: 'The host accepted the new count' },
  ]);

  function apply() {
    if (!plan) return;
    stage = 'applying';
    progress = 0;
    failure = null;
    // Where each example outcome stops, and what it says.
    const stops: Record<string, { at: number; title: string; code: string; sent: boolean; again: string } | undefined> = {
      signature: { at: 1, title: 'The worker fleet plan is invalid or has been modified', code: 'INVALID_INPUT', sent: false, again: 'Prepare a new plan. A plan cannot be edited after it is signed.' },
      expired: { at: 2, title: 'The worker fleet plan has expired', code: 'CONFLICT', sent: false, again: 'Prepare a new plan and review it again.' },
      changed: { at: 3, title: 'The worker fleet changed before apply', code: 'CONFLICT', sent: false, again: 'Prepare a new plan to review the fleet as it is now.' },
      adapter: { at: 6, title: 'The fleet host failed after the plan was sent', code: 'UNKNOWN_OUTCOME', sent: true, again: 'Check the fleet itself before preparing another plan. The host may have applied some or all of the change.' },
    };
    const stop = satisfied && outcome !== 'signature' && outcome !== 'expired' && outcome !== 'changed' ? undefined : stops[outcome];
    const done = satisfied && !stop ? 3 : 6;
    const upto = stop ? stop.at - 1 : done;
    for (let step = 1; step <= upto; step += 1) later(() => (progress = step), step * 320);
    later(() => {
      if (stop) {
        stage = 'failed';
        failure = { ...stop, stoppedAt: stop.at };
      } else stage = 'applied';
    }, (upto + 1) * 320);
  }

  function reset() {
    stage = 'edit';
    plan = null;
    failure = null;
    progress = 0;
    outcome = 'applies';
    open = false;
  }
  function again() {
    const keep = desired;
    reset();
    desired = keep;
    prepare();
  }
  const change = $derived(plan ? plan.replicas - plan.observed.replicas : 0);
  const plural = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'replica' : 'replicas'}`;
  // Steps shows what ran. The step that failed, and the ones after it, are said in words under it: Steps has no failed or unknown mark.
  const ran = $derived(checks.slice(0, stage === 'failed' && failure ? failure.stoppedAt - 1 : satisfied ? 3 : checks.length).map((step, index) => ({ ...step, done: index < progress })));
  const notRun = $derived(stage === 'failed' && failure ? checks.slice(failure.stoppedAt).map((step) => step.label) : []);
  const title = $derived(plan ? (change === 0 ? `Keep ${plan.observed.fleetId} at ${plan.replicas}` : `Scale ${plan.observed.fleetId} from ${plan.observed.replicas} to ${plan.replicas}`) : 'Scale the fleet');
</script>

<ExampleControls>
  <Select id="fleet-outcome-prepare" size="sm" bind:value={outcome} label="Example: what the fleet host does" options={fleetOutcomes} />
</ExampleControls>

{#if !installed}
  <Callout variant="neutral" title="Worker fleet scaling is not installed here">
    Scaling is available only when the host connects a fleet it controls. A host enables <code>worker-fleet prepare</code> and <code>worker-fleet apply</code> by passing a <code>WorkerFleetAdapter</code> as <code>workerFleet</code> to <code>createTemporalOperator</code>. Until then this server cannot read or change any Worker fleet.
  </Callout>
{:else}
  <div class="fleet">
    <p class="now"><span class="muted">Fleet</span> <code>{fleet.fleetId}</code> <span class="muted">has</span> {plural(fleet.replicas)}</p>
    <div class="ask">
      <div class="field"><NumberInput id="fleet-replicas" label="Desired replicas" description="A whole number from 0 to 10,000." min={0} max={10000} value={target} onValueChange={(next) => (desired = next)} {error} /></div>
      {#if open || stage === 'review' || stage === 'applying' || stage === 'applied' || stage === 'failed'}
        <span class="current"><Button variant="secondary" label="Plan under review" aria-pressed="true" aria-current="true" onclick={() => {}} /></span>
      {:else}
        <Button variant="secondary" label="Prepare a plan" onclick={prepare} disabled={stage === 'preparing' || desired === null || !!error} />
        {#if desired === null && stage !== 'preparing'}<Text variant="caption" as="span">Now {plural(fleet.replicas)}. Change the count to prepare a plan.</Text>{/if}
      {/if}
    </div>
    {#if stage === 'preparing'}
      <Text variant="caption" as="p">Reading the fleet. Nothing changes yet.</Text>
    {:else if stage === 'refused'}
      {#if outcome === 'forbidden'}
        <Callout variant="warning" title="You may not prepare a plan for this queue">The host did not read the fleet, and nothing was prepared or sent. <code class="error-code">FORBIDDEN</code></Callout>
      {:else}
        <Callout variant="warning" title="The host could not read the fleet">Its fleet source did not answer, so there is no current count to plan against. Nothing was prepared or sent. Try again, or check the fleet host. <code class="error-code">UNAVAILABLE</code></Callout>
      {/if}
    {/if}
  </div>

  {#if plan && open}
    <Drawer bind:open title={title} ariaLabelledby="fleet-review-title" placement={phone ? 'bottom' : 'right'} modal={phone || overlay} size={medium ? 'sm' : 'md'} class="fleet-review">
      {#snippet header()}
        <div class="head">
          <h2 id="fleet-review-title">{title}</h2>
          <Button iconOnly variant="ghost" size="sm" label="Close review" onclick={() => (open = false)}>
            {#snippet leadingIcon()}<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>{/snippet}
          </Button>
        </div>
      {/snippet}

      <div class="review">
        {#if stage === 'review'}
          <dl class="facts">
            <div><dt>Change</dt><dd>{change === 0 ? 'None, the fleet already has this count' : `${change > 0 ? 'Add' : 'Remove'} ${plural(Math.abs(change))}`}</dd></div>
            <div><dt>Revision</dt><dd><code>{plan.observed.revision}</code></dd></div>
            <div><dt>Prepared</dt><dd>{utcClock(plan.preparedAt)}, expires {utcClock(plan.preparedAt + lifetime)} UTC</dd></div>
          </dl>
          {#if plan.replicas === 0}
            <Callout variant="warning" title="Zero replicas leaves nothing to poll this queue">
              Open runs on <code>{queue}</code> make no progress until a Worker polls it again. <Link href={href('task-queue', { queue, pollers: 'none' })}>See a queue with no pollers</Link>
            </Callout>
          {/if}
          <div class="list">
            <h3>If you apply it</h3>
            <ul>
              {#if change === 0}
                <li>Nothing is sent to the host, because the fleet already has {plural(plan.replicas)} at this revision.</li>
              {:else}
                <li>The host sets <code>{plan.observed.fleetId}</code> to {plural(plan.replicas)}, only if its revision is still <code>{plan.observed.revision}</code>. Replicas start or stop on the host's own schedule.</li>
              {/if}
              <li>It does not change slots, rate limits or routing, and it does not show that this count clears a backlog.</li>
            </ul>
          </div>
          <Collapsible variant="flat" trigger="Technical details">
            <dl class="facts">
              <div><dt>Digest <CopyButton value={plan.digest} label="Copy the plan digest" copiedLabel="Digest copied" /></dt><dd><code title={plan.digest}>{short(plan.digest)}</code></dd></div>
              <div><dt>Signature <CopyButton value={plan.signature} label="Copy the plan signature" copiedLabel="Signature copied" /></dt><dd><code title={plan.signature}>{short(plan.signature)}</code></dd></div>
            </dl>
          </Collapsible>
        {:else}
          <Steps steps={ran} variant="status" orientation="vertical" label="Apply progress" />
          {#if stage === 'failed' && failure}
            <Callout variant="warning" title={failure.sent ? 'Unknown, check the fleet' : failure.title}>
              {failure.sent ? failure.title + '. Outcome: unknown.' : 'Nothing was sent to the host (outcome: not-dispatched).'} {failure.again}{' '}<code class="error-code">{failure.code}</code>
              {#snippet action()}{#if !failure?.sent}<Button variant="secondary" size="sm" label="Prepare a new plan" onclick={again} />{/if}{/snippet}
            </Callout>
            {#if notRun.length}<Text variant="caption" as="p">Not run: {notRun.join('; ')}.</Text>{/if}
          {/if}
          {#if stage === 'applied'}
            {#if change === 0}
              <Callout variant="success" title="Completed with no change">The fleet already had {plural(plan.replicas)} at revision <code>{plan.observed.revision}</code>, so nothing was sent.</Callout>
            {:else}
              <Callout variant="success" title="The host accepted the new count">
                That is the host's acknowledgement, not proof that Workers are polling yet. <Link href={href('task-queue', { queue })}>See the queue's pollers</Link>
              </Callout>
            {/if}
          {/if}
        {/if}
      </div>

      {#snippet footer()}
        {#if stage === 'review'}
          <div class="apply">
            <Text variant="caption" as="p">Changes your worker fleet, outside Temporal.</Text>
            <InlineConfirm presentation="two-press" confirmLabel={change === 0 ? 'Apply plan: keep this count' : `Apply plan: set ${plural(plan.replicas)}`} armedLabel="Press again to apply" armedHint="Sends the reviewed digest as the confirmation" requestKey={`fleet-${generation}`} destructive={plan.replicas === 0} onConfirm={apply} />
          </div>
        {:else}
          <Button variant="secondary" label="Close" onclick={() => (open = false)} />
        {/if}
      {/snippet}
    </Drawer>
  {/if}
{/if}

<style>
  .fleet { display: grid; gap: var(--cinder-space-4); }
  .now { margin: 0; }
  .muted { color: var(--cinder-text-muted); }
  .ask { display: flex; flex-wrap: wrap; gap: var(--cinder-space-4); align-items: end; }
  .field { inline-size: min(14rem, 100%); }
  .current { display: inline-flex; }
  .current :global(.cinder-button) { min-inline-size: max-content; background: var(--cinder-selected-background); border-color: transparent; color: var(--cinder-text-default); opacity: 1; cursor: default; }
  code { font-family: var(--cinder-font-mono); }
  /* The drawer takes the plan review's measures, so a fleet review and any other review read as one kind of panel. */
  :global(.fleet-review .cinder-drawer__panel[data-cinder-placement='right'][data-cinder-size='sm']) { width: min(24rem, 100vw); }
  :global(.fleet-review .cinder-drawer__panel[data-cinder-placement='bottom']) { width: 100%; max-width: 100vw; }
  :global(.fleet-review .cinder-drawer__panel .cinder-drawer__header) { padding: var(--cinder-space-5); padding-block-end: var(--cinder-space-3); justify-content: flex-start; }
  :global(.fleet-review .cinder-drawer__close) { display: none; }
  :global(.fleet-review .cinder-drawer__body) { flex: 0 1 auto; }
  :global(.fleet-review .cinder-drawer__body:focus), :global(.fleet-review .cinder-drawer__body:focus-visible) { outline: none; box-shadow: none; }
  .head { display: flex; gap: var(--cinder-space-3); align-items: flex-start; justify-content: space-between; min-inline-size: 0; inline-size: 100%; }
  .head h2 { flex: 1 1 0; margin: 0; font-size: var(--cinder-text-lg); font-weight: 600; overflow-wrap: anywhere; min-inline-size: 0; }
  .head :global(.cinder-button) { flex: none; }
  .review { display: grid; gap: var(--cinder-space-5); }
  .facts { margin: 0; display: grid; gap: var(--cinder-space-2); }
  .facts > div { display: grid; grid-template-columns: 6.5rem minmax(0, 1fr); gap: var(--cinder-space-3); align-items: baseline; }
  dt { color: var(--cinder-text-muted); font-size: var(--cinder-text-sm); }
  dd { margin: 0; min-inline-size: 0; overflow-wrap: anywhere; }
  .list { display: grid; gap: var(--cinder-space-2); }
  .list h3 { margin: 0; font-size: var(--cinder-text-base); font-weight: 600; }
  .list ul { margin: 0; padding-inline-start: var(--cinder-space-5); display: grid; gap: var(--cinder-space-2); max-inline-size: 75ch; }
  .apply { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; justify-content: flex-end; inline-size: 100%; }
  .apply :global(p) { flex: 1 1 12rem; margin: 0; }
</style>

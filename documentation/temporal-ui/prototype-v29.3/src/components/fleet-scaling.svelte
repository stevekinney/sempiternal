<script lang="ts">
  // `worker-fleet.prepare` then `worker-fleet.apply`: set a desired replica count, review the signed
  // plan, apply it with its digest. It changes infrastructure the host owns, outside Temporal. The
  // review borrows the plan review's layout, but a fleet has no direct command and its own failures,
  // so it is a sibling and not a reuse of that component.
  import { Badge, Button, Callout, Collapsible, DescriptionList, InlineConfirm, Link, NumberInput, Select, Steps, Text } from '@lostgradient/cinder';
  import { clock, baseTime, fleetFor, fleetOutcomes } from '../sample-capacity';
  import { href } from '../links';

  let { queue, installed }: { queue: string; installed: boolean } = $props();

  const lifetime = 5 * 60 * 1000;
  const fleet = $derived(fleetFor(queue));
  let desired = $state<number | null>(null);
  const target = $derived(desired ?? fleet.replicas);
  let outcome = $state('applies');
  type Stage = 'edit' | 'preparing' | 'review' | 'applying' | 'applied' | 'failed' | 'refused';
  let stage = $state<Stage>('edit');
  let progress = $state(0);
  let failure = $state<{ title: string; code: string; sent: boolean; again: string } | null>(null);
  let plan = $state<{ replicas: number; observed: typeof fleet; preparedAt: number; digest: string; signature: string } | null>(null);
  let generation = $state(0);
  const timers: ReturnType<typeof setTimeout>[] = [];
  const later = (callback: () => void, delay: number) => timers.push(setTimeout(callback, delay));
  $effect(() => () => timers.forEach(clearTimeout));

  const error = $derived(desired === null ? undefined : !Number.isInteger(desired) || desired < 0 || desired > 10_000 ? 'Use a whole number from 0 to 10,000.' : undefined);
  const satisfied = $derived(plan !== null && plan.replicas === plan.observed.replicas);
  // A plan's digest and signature are 64 hexadecimal characters; these are examples, not computed.
  const hex = (seed: number) => Array.from({ length: 64 }, (_, index) => '0123456789abcdef'[(seed * (index + 7) + index * index) % 16]).join('');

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
    }, 400);
  }

  const checks = $derived([
    { id: 'signature', label: 'Signature and digest verified', description: 'The plan is exactly what was prepared, and the digest you send is its own' },
    { id: 'expiry', label: 'Plan not expired', description: 'A plan lasts five minutes' },
    { id: 'revision', label: 'Fleet revision compared with the plan', description: 'The host reads the fleet again and refuses if it changed' },
    { id: 'authorize', label: 'Authorization checked again' },
    { id: 'dispatch', label: 'Sent to the fleet host', description: 'Outside Temporal' },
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
        failure = stop;
      } else stage = 'applied';
    }, (upto + 1) * 320);
  }

  function again() {
    stage = 'edit';
    plan = null;
    failure = null;
    progress = 0;
    outcome = 'applies';
  }
  const change = $derived(plan ? plan.replicas - plan.observed.replicas : 0);
  const plural = (n: number) => `${n.toLocaleString('en-US')} ${n === 1 ? 'replica' : 'replicas'}`;
</script>

{#if !installed}
  <Callout variant="neutral" title="Worker fleet scaling is not installed here">
    Scaling is available only when the host connects a fleet it controls. A host enables <code>worker-fleet prepare</code> and <code>worker-fleet apply</code> by passing a <code>WorkerFleetAdapter</code> as <code>workerFleet</code> to <code>createTemporalOperator</code>. Until then this server cannot read or change any Worker fleet, and Temporal itself never starts or stops Workers.
  </Callout>
{:else}
  <div class="fleet">
    <Callout variant="warning" title="This changes infrastructure outside Temporal">
      Applying sets the replica count of <code>{fleet.fleetId}</code> on the host that runs your Workers. Temporal does not start or stop Workers; it only shows them once they poll. The observations on this page do not show that more replicas would clear a backlog.
    </Callout>

    {#if stage === 'edit' || stage === 'preparing' || stage === 'refused'}
      <DescriptionList
        stack
        items={[
          { term: 'Queue', definition: { type: 'code', value: queue } },
          { term: 'Fleet the host resolved', definition: { type: 'code', value: fleet.fleetId } },
          { term: 'Replicas now', definition: String(fleet.replicas) },
        ]}
      />
      <div class="ask">
        <NumberInput id="fleet-replicas" label="Desired replicas" description="A whole number from 0 to 10,000." min={0} max={10000} value={target} onValueChange={(next) => (desired = next)} {error} />
        <div><Button variant="secondary" label="Prepare a plan" onclick={prepare} disabled={stage === 'preparing' || desired === null || !!error} /></div>
      </div>
      {#if stage === 'preparing'}
        <Text variant="caption" as="p">Reading the fleet to prepare the plan. Nothing is changed yet.</Text>
      {:else if stage === 'refused'}
        {#if outcome === 'forbidden'}
          <Callout variant="warning" title="You may not prepare a plan for this queue">The host did not read the fleet, and nothing was prepared or sent. <code class="error-code">FORBIDDEN</code></Callout>
        {:else}
          <Callout variant="warning" title="The host could not read the fleet">Its fleet source did not answer, so there is no current count to plan against. Nothing was prepared or sent. Try again, or check the fleet host. <code class="error-code">UNAVAILABLE</code></Callout>
        {/if}
      {:else}
        <Text variant="caption" as="p">Preparing is a read. It records the fleet as it is now and signs a plan that lasts five minutes.</Text>
      {/if}
    {:else if plan}
      <section class="review" aria-labelledby="fleet-review-title">
        <header class="head">
          <div class="title">
            <h3 id="fleet-review-title">Review: {change === 0 ? `keep ${plural(plan.replicas)}` : `scale ${plan.observed.fleetId} from ${plan.observed.replicas} to ${plan.replicas}`}</h3>
            <Badge size="sm" variant="neutral">Plan</Badge>
          </div>
          {#if stage === 'review'}<Button variant="secondary" size="sm" label="Close review" onclick={again} />{/if}
        </header>

        <DescriptionList
          stack
          items={[
            { term: 'Queue', definition: { type: 'code', value: queue } },
            { term: 'Fleet', definition: { type: 'code', value: plan.observed.fleetId } },
            { term: 'Current replicas', definition: String(plan.observed.replicas) },
            { term: 'Desired replicas', definition: String(plan.replicas) },
            { term: 'Change', definition: change === 0 ? 'None, the fleet already has this count' : `${change > 0 ? 'Add' : 'Remove'} ${plural(Math.abs(change))}` },
            { term: 'Fleet revision', definition: { type: 'code', value: plan.observed.revision } },
            { term: 'Prepared', definition: `${clock(plan.preparedAt)}, expires ${clock(plan.preparedAt + lifetime)}: plans last five minutes` },
            { term: 'Digest', definition: { type: 'code', value: plan.digest } },
            { term: 'Signature', definition: { type: 'code', value: plan.signature } },
          ]}
        />

        {#if plan.replicas === 0}
          <Callout variant="warning" title="Zero replicas leaves nothing to poll this queue">
            Open runs on <code>{queue}</code> make no progress until a Worker polls it again.
            <Link href={href('task-queue', { queue, pollers: 'none' })}>See a queue with no pollers</Link>
          </Callout>
        {/if}

        <div class="list">
          <Text variant="h4" as="h4">If you apply it</Text>
          <ul>
            {#if change === 0}
              <li>Nothing is dispatched to the host, because the fleet already has {plural(plan.replicas)} at this revision. Applying completes with no change.</li>
            {:else}
              <li>The host sets <code>{plan.observed.fleetId}</code> to {plural(plan.replicas)}, only if its revision is still <code>{plan.observed.revision}</code>.</li>
              <li>Replicas start or stop on the host's own schedule. Temporal shows the Workers once they poll, which can take a while.</li>
            {/if}
          </ul>
        </div>
        <div class="list">
          <Text variant="h4" as="h4">What this plan does not cover</Text>
          <ul>
            <li>It does not change slots per Worker, rate limits, routing or versions.</li>
            <li>It does not show that this count is the right one, or that more Workers would clear a backlog.</li>
          </ul>
        </div>

        <Callout variant="neutral" title="The fleet can still change">
          Applying checks the signature and expiry, reads the fleet again, asks the host for authorization again, then sends the change. The fleet can change between that last read and the dispatch, so a review lowers the risk and does not remove it.
        </Callout>

        {#if stage === 'review'}
          <div class="apply">
            <InlineConfirm presentation="two-press" confirmLabel={change === 0 ? 'Apply plan: keep this count' : `Apply plan: set ${plural(plan.replicas)}`} armedLabel="Press again to apply" armedHint="Sends the reviewed digest as the confirmation" requestKey={`fleet-${generation}`} destructive onConfirm={apply} />
          </div>
        {:else}
          <Steps steps={checks.slice(0, satisfied ? 3 : checks.length).map((step, index) => ({ ...step, done: index < progress }))} variant="status" orientation="vertical" label="Apply progress" />
        {/if}

        {#if stage === 'failed' && failure}
          <Callout variant="warning" title={failure.title}>
            {failure.sent ? 'The change was sent to the fleet host (outcome: unknown).' : 'Nothing was sent to the host (outcome: not-dispatched).'} {failure.again} <code class="error-code">{failure.code}</code>
            {#snippet action()}<Button variant="secondary" size="sm" label="Prepare a new plan" onclick={again} />{/snippet}
          </Callout>
        {/if}

        {#if stage === 'applied'}
          {#if change === 0}
            <Callout variant="success" title="Completed with no change">The fleet already had {plural(plan.replicas)} at revision <code>{plan.observed.revision}</code>, so nothing was dispatched.</Callout>
          {:else}
            <Callout variant="success" title="The host accepted the new count">
              The host accepted {plural(plan.replicas)} for <code>{plan.observed.fleetId}</code>. That is the host's acknowledgement, not proof that Workers are polling yet; check the queue's pollers.
              <Link href={href('task-queue', { queue })}>See the queue's pollers</Link>
            </Callout>
          {/if}
          <div><Button variant="secondary" size="sm" label="Start another plan" onclick={again} /></div>
        {/if}

        <Collapsible variant="flat" trigger="Example controls: try the other outcomes">
          <div class="examples">
            <Text variant="caption" as="p">These controls exist only in this prototype. They stand in for what a real fleet host decides.</Text>
            <Select id="fleet-outcome" bind:value={outcome} label="If the plan is applied, the example" options={fleetOutcomes.filter((item) => item.value !== 'forbidden' && item.value !== 'unavailable')} />
          </div>
        </Collapsible>
      </section>
    {/if}

    {#if stage === 'edit' || stage === 'preparing' || stage === 'refused'}
      <Collapsible variant="flat" trigger="Example controls: try the other outcomes">
        <div class="examples">
          <Text variant="caption" as="p">These controls exist only in this prototype. They stand in for what a real fleet host decides.</Text>
          <Select id="fleet-outcome-prepare" bind:value={outcome} label="The example" options={fleetOutcomes} />
        </div>
      </Collapsible>
    {/if}
  </div>
{/if}

<style>
  .fleet { display: grid; gap: var(--cinder-space-4); }
  .ask { display: flex; flex-wrap: wrap; gap: var(--cinder-space-4); align-items: end; }
  .review { display: grid; gap: var(--cinder-space-4); padding-block-start: var(--cinder-space-5); border-block-start: 1px solid var(--cinder-border-faint); }
  .head { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; justify-content: space-between; }
  .title { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; }
  h3 { margin: 0; font-size: var(--cinder-font-size-lg, 1.1rem); font-weight: 600; overflow-wrap: anywhere; }
  .list { display: grid; gap: var(--cinder-space-2); }
  .list ul { margin: 0; padding-inline-start: var(--cinder-space-5); display: grid; gap: var(--cinder-space-1); }
  .examples { display: grid; gap: var(--cinder-space-3); justify-items: start; }
  code { font-family: var(--cinder-font-mono); }
</style>

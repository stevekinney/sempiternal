<script lang="ts">
  // Why an action is not offered, from what `connection.capabilities` reported for that exact call.
  // Each kind of result has its own words, because each has its own remedy: install, configure,
  // sign in, ask for access, wait for evidence, or use a reviewed plan. An action that is simply
  // available draws nothing, unless the server also advertised support, which is shown as context.
  import { Callout, Select, Text } from '@lostgradient/cinder';
  import ExampleControls from './example-controls.svelte';
  import { advertisedVersion, capabilityCopy, capabilityExampleOptions, hostEnables, localTime, type CapabilityKind, type CapabilityEntry } from '../sample-operator';

  let {
    kind = $bindable(),
    operation,
    serverSupport,
    viaPlan = false,
    observedAt,
    selectable = false,
    exampleLabel,
    inNotes = false,
    consequence,
    lean = false,
    planNote,
  }: {
    kind: CapabilityKind;
    /** The operation the proposed call names, such as `batch.start`. */
    operation: string;
    /** What Temporal's System Info advertised, for the families that carry it. */
    serverSupport?: CapabilityEntry['serverSupport'];
    /** The action already goes through a reviewed plan, so a plan-only host changes nothing for it. */
    viaPlan?: boolean;
    observedAt?: number;
    /** Adds the prototype's example control, which stands in for what a real host would report. */
    selectable?: boolean;
    exampleLabel?: string;
    /** Draws the example control in the design notes strip instead of in the page. */
    inNotes?: boolean;
    /** What this leaves as it is, said in the same notice, such as "The run stays paused." */
    consequence?: string;
    /** Milestone 4 pages: say something only when it changes what the person can do. A reviewed-plan host draws a note only if the page names one, and a server that advertises the feature adds nothing. */
    lean?: boolean;
    /** With `lean`, the one sentence a plan-required host gets, such as which controls open a review instead. */
    planNote?: string;
  } = $props();

  const copy = $derived(capabilityCopy[kind]);
  const family = $derived(operation.split('.')[0]);
  const feature = $derived(family === 'schedule' ? 'Schedules' : 'Build ID versioning');
  const reviewedAlready = $derived(kind === 'plan-required' && viaPlan);
  const quiet = $derived(kind === 'available' || kind === 'preview');
  const leanPlan = $derived(lean && kind === 'plan-required');
</script>

<div class="reason" data-capability-kind={kind} data-capability-operation={operation}>
  {#if selectable && inNotes}
    <ExampleControls><Select id="capability-example" size="sm" label={exampleLabel ?? `Example: what this connection reports for ${operation}`} value={kind} onValueChange={(next: string) => (kind = next as CapabilityKind)} options={capabilityExampleOptions} /></ExampleControls>
  {:else if selectable}
    <Select id="capability-example" size="sm" label={exampleLabel ?? `Example: what this connection reports for ${operation}`} value={kind} onValueChange={(next: string) => (kind = next as CapabilityKind)} options={capabilityExampleOptions} />
  {/if}
  {#if quiet}
    {#if kind === 'preview'}<Text variant="caption" as="p">{copy.title}.</Text>{/if}
  {:else if leanPlan}
    {#if planNote && !viaPlan}<Text variant="caption" as="p">{planNote}</Text>{/if}
  {:else if reviewedAlready}
    <Callout variant="neutral" title="This action already goes through a reviewed plan">
      This host sends <code>{operation}</code> only from a plan someone reviewed, and every apply on this page already starts from one. Nothing here is held back.
    </Callout>
  {:else}
    <Callout variant={copy.tone === 'warning' ? 'warning' : copy.tone === 'info' ? 'info' : 'neutral'} title={copy.title}>
      {copy.body}{#if consequence}{' '}{consequence}{/if}
      {#if kind === 'host-configuration' || kind === 'not-installed'}
        {#if kind === 'host-configuration'}<span class="enables"> {hostEnables(operation)}</span>{/if}
      {/if}
       <code class="error-code">{operation}</code>{#if observedAt} <span class="error-code">checked {localTime(observedAt, false)}</span>{/if}
    </Callout>
  {/if}
  {#if serverSupport && !(lean && serverSupport.state === 'advertised')}
    <Text variant="caption" as="p">
      {#if serverSupport.state === 'advertised'}
        Temporal {serverSupport.serverVersion || advertisedVersion} advertises {feature}. That describes the server software. It does not mean this namespace allows it, and it does not mean you may use it.
      {:else}
        Temporal {serverSupport.serverVersion || advertisedVersion} does not advertise {feature} in its System Info. The host's own evidence above still decides what is offered here, and a call may be refused.
      {/if}
    </Text>
  {/if}
</div>

<style>
  /* The notice runs the column's width, like the table under it; only the prototype's example control keeps a short measure. */
  .reason { display: grid; gap: var(--cinder-space-2); }
  .reason > :global(:first-child:not(.cinder-callout)) { max-inline-size: 44rem; }
  /* When nothing is drawn (the action is available and the example control lives in the notes), the wrapper takes no room and adds no gap. */
  .reason:not(:has(*)) { display: none; }
  code { font-family: var(--cinder-font-mono); }
</style>

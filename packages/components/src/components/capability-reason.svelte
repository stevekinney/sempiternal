<script lang="ts">
  // Why an action is not offered, from what `connection.capabilities` reported for that exact call.
  // Each kind of result has its own words, because each has its own remedy: install, configure,
  // sign in, ask for access, wait for evidence, or use a reviewed plan. A held-back control renders
  // this instead of disappearing, so every feature is visible with a reason. An action that is
  // simply available draws nothing, unless the server also advertised support, which is context.
  import { Button, Callout, Text } from '@lostgradient/cinder';
  import {
    capabilityCopy,
    hostEnables,
    type CapabilityEntry,
    type CapabilityKind,
  } from '../lib/capability.js';
  import { localTime } from '../lib/time.js';

  let {
    kind,
    operation,
    serverSupport,
    viaPlan = false,
    observedAt,
    control,
    consequence,
    appliesTo,
  }: {
    kind: CapabilityKind;
    /** The operation the proposed call names, such as `batch.start`. */
    operation: string;
    /** What Temporal's System Info advertised, for the families that carry it. */
    serverSupport?: CapabilityEntry['serverSupport'];
    /** The action already goes through a reviewed plan, so a plan-only host changes nothing for it. */
    viaPlan?: boolean;
    observedAt?: number;
    /** The label of the action this reason holds back. When the kind blocks, it renders disabled above the reason. */
    control?: string;
    /** What the held-back call leaves as it is, said in the same notice, such as "The run stays paused." */
    consequence?: string;
    /** The actions one reason covers, said as the callout's own last line. */
    appliesTo?: readonly string[];
  } = $props();

  const copy = $derived(capabilityCopy[kind]);
  const feature = $derived(
    operation.split('.')[0] === 'schedule'
      ? 'Schedules'
      : 'Build ID versioning',
  );
  const reviewedAlready = $derived(kind === 'plan-required' && viaPlan);
  const quiet = $derived(kind === 'available' || kind === 'preview');
</script>

<div
  class="reason"
  data-capability-kind={kind}
  data-capability-operation={operation}
>
  {#if control !== undefined && copy.blocks}
    <div><Button variant="secondary" size="sm" label={control} disabled /></div>
  {/if}
  {#if quiet}
    {#if kind === 'preview'}<Text variant="caption" as="p">
        {copy.title}.
      </Text>{/if}
  {:else if reviewedAlready}
    <Callout
      variant="neutral"
      title="This action already goes through a reviewed plan"
    >
      This host sends <code>{operation}</code> only from a plan someone reviewed,
      and every apply on this page already starts from one. Nothing here is held back.
    </Callout>
  {:else}
    <Callout
      variant={copy.tone === 'warning'
        ? 'warning'
        : copy.tone === 'info'
          ? 'info'
          : 'neutral'}
      title={copy.title}
    >
      {copy.body}{#if consequence}{' '}{consequence}{/if}
      {#if kind === 'host-configuration'}<span class="enables">
          {hostEnables(operation)}
        </span>{/if}
      <span class="error-code operation">
        Operation
        <code class="error-code" data-capability-call={operation}>
          {operation}
        </code>
      </span>{#if observedAt}{' '}<span class="error-code">
          checked {localTime(observedAt, false)}
        </span>
      {/if}
      {#if appliesTo !== undefined && appliesTo.length > 0}
        <p class="applies">Applies to: {appliesTo.join(', ')}.</p>
      {/if}
    </Callout>
  {/if}
  {#if serverSupport}
    <Text variant="caption" as="p">
      {#if serverSupport.state === 'advertised'}
        Temporal {serverSupport.serverVersion} advertises {feature}. That
        describes the server software. It does not mean this namespace allows
        it, and it does not mean you may use it.
      {:else}
        Temporal {serverSupport.serverVersion} does not advertise {feature} in its
        System Info. The host's own evidence above still decides what is offered here,
        and a call may be refused.
      {/if}
    </Text>
  {/if}
</div>

<style>
  /* The notice runs the column's width, like the heading and the table beside it, so it shares
     their start edge and their end edge. */
  .reason {
    display: grid;
    gap: var(--cinder-space-2);
  }
  .reason:empty {
    display: none;
  }
  .applies {
    margin-block: var(--cinder-space-2) 0;
    font-size: var(--cinder-text-sm);
    color: var(--cinder-text-muted);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
  /* The call a result is about, and when it was checked, follow the sentence as a small suffix. */
  .error-code {
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
  }
  /* The word and the id it names wrap as one, and an id longer than the line still breaks. */
  .operation {
    display: inline-block;
    overflow-wrap: anywhere;
  }
</style>

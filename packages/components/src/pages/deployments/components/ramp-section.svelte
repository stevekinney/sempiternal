<script lang="ts">
  // The ramp of the version the page is about: the share of new runs it takes, set by a Slider in
  // steps of five and sent with the conflict token the page last read. What the write got is said
  // under the control: set, stale (someone else changed the ramp), or refused because another
  // identity manages the deployment. Setting the ramp is a direct call, never a plan.
  import { Button, Slider, Text } from '@lostgradient/cinder';
  import { untrack, type Snippet } from 'svelte';
  import type { OperationError } from 'sempiternal-web';
  import ErrorMessage from '../../../components/error-message.svelte';
  import {
    rampMaximum,
    rampMinimum,
    rampStep,
  } from '../lib/deployment-requests.js';

  let {
    serverRamp,
    held,
    send,
    reason,
  }: {
    /** The share the server holds now. */
    serverRamp: number;
    /** True when the host holds back the ramp, so the control is shown disabled with its reason. */
    held: boolean;
    /** Sends `deployment.set-ramping`; rejects with the operation's error. */
    send: (percentage: number) => Promise<void>;
    /** Why the ramp is held back, from `connection.capabilities`. */
    reason?: Snippet;
  } = $props();

  let ramp = $state(untrack(() => serverRamp));
  // The slider starts at what the server holds and follows it when a read changes it.
  $effect(() => {
    ramp = serverRamp;
  });

  type Write =
    | { state: 'idle' }
    | { state: 'sending' }
    | { state: 'sent'; percentage: number }
    | { state: 'stale' }
    | { state: 'managed' }
    | { state: 'failed'; error: OperationError };
  let write = $state.raw<Write>({ state: 'idle' });

  async function set() {
    const percentage = ramp;
    write = { state: 'sending' };
    try {
      await send(percentage);
      write = { state: 'sent', percentage };
    } catch (cause) {
      const error = (cause as { detail?: OperationError }).detail;
      write =
        error?.code === 'CONFLICT'
          ? { state: 'stale' }
          : error?.code === 'FORBIDDEN'
            ? { state: 'managed' }
            : {
                state: 'failed',
                error: error ?? {
                  code: 'INTERNAL',
                  operationId: 'deployment.set-ramping',
                  message: 'The request could not be completed.',
                  retry: 'unknown',
                  outcome: 'not-dispatched',
                },
              };
    }
  }
</script>

<div class="ramp" data-ramp>
  <Slider
    disabled={held}
    label="Share of new runs"
    min={rampMinimum}
    max={rampMaximum}
    step={rampStep}
    displayValue={(value: number) => `${value}%`}
    value={ramp}
    onValueChange={(next: number) => {
      ramp = next;
      write = { state: 'idle' };
    }}
  />
  <div class="row">
    <Button
      variant="primary"
      label={ramp === serverRamp ? 'Set ramp' : `Set ramp to ${ramp}%`}
      disabled={held || ramp === serverRamp || write.state === 'sending'}
      onclick={() => void set()}
    />
    <Text variant="caption" as="span">Now {serverRamp}%</Text>
  </div>
  <div role="status" data-ramp-write={write.state}>
    {#if write.state === 'stale'}
      <Text as="p">
        Someone else changed the ramp. Read it again before setting it.
        <code class="error-code">CONFLICT</code>
      </Text>
    {:else if write.state === 'managed'}
      <Text as="p">
        Another identity manages this deployment, so its ramp is set there.
        <code class="error-code">FORBIDDEN</code>
      </Text>
    {:else if write.state === 'sent'}
      <Text as="p">Ramp set to {write.percentage}%.</Text>
    {:else if write.state === 'failed'}
      <Text as="p">
        <ErrorMessage message={write.error.message} code={write.error.code} />
      </Text>
    {/if}
  </div>
  {@render reason?.()}
</div>

<style>
  .ramp {
    display: grid;
    gap: var(--cinder-space-4);
    max-inline-size: 32rem;
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-3);
    align-items: center;
  }
  .error-code {
    font-family: var(--cinder-font-mono);
    font-size: var(--cinder-text-xs);
    color: var(--cinder-text-muted);
  }
</style>

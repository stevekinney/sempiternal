<script lang="ts">
  // What the page shows once a reviewed plan has applied: the activity is read again and the page
  // says what Temporal shows now, because what Temporal shows now does not prove that this
  // request caused it.
  import { Callout, Text } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import {
    activityPhase,
    attemptLabel,
    maximumAttempts,
    phaseLooks,
  } from '../lib/activity-facts.js';
  import type { ActivityAction, ActivityDescription } from '../operations.js';

  let {
    action,
    current,
    onapplied,
  }: {
    action: ActivityAction;
    current: () => ActivityDescription | 'gone' | undefined;
    onapplied: () => Promise<void>;
  } = $props();
  // The activity is read again once, when this appears, and never again by a re-render.
  let reading = $state.raw<Promise<void> | undefined>();
  $effect(() => {
    reading = untrack(() => onapplied());
  });

  /** Whether what Temporal shows now is what the action asks for. A delete is settled only when the activity is gone. */
  const settledBy = (
    performed: ActivityAction,
    description: ActivityDescription,
  ) =>
    performed === 'cancel'
      ? activityPhase(description.info) === 'canceled'
      : performed === 'terminate'
        ? activityPhase(description.info) === 'terminated'
        : performed === 'reset'
          ? description.info.attempt <= 1
          : false;
</script>

{#if reading !== undefined}
  {#await reading}
    <Text variant="caption" as="p" role="status">
      Reading the activity again.
    </Text>
  {:then}
    {@const now = current()}
    <div
      class="applied"
      role="status"
      data-after-apply={now === 'gone' ? 'gone' : 'present'}
    >
      {#if now === 'gone'}
        <Callout
          variant={action === 'delete' ? 'success' : 'warning'}
          title="Temporal no longer finds this activity"
        >
          The activity was read again after the apply and is not there.
        </Callout>
      {:else if now === undefined}
        <Callout variant="warning" title="The activity could not be read again">
          This page cannot say what Temporal shows now.
        </Callout>
      {:else}
        {@const phase = activityPhase(now.info)}
        {@const settled = settledBy(action, now)}
        <Callout
          variant={settled ? 'success' : 'warning'}
          title={`Temporal shows ${phaseLooks[phase].word}, ${attemptLabel(now.info.attempt, maximumAttempts(now.info.observation)).toLowerCase()}`}
        >
          {#if action === 'delete'}
            The delete may not have taken effect yet.
          {:else if settled}
            That matches what the plan asked for.
          {:else}
            That may not match yet. Cancellation reaches a running attempt at
            its next heartbeat, and other actions can take a moment.
          {/if}
        </Callout>
      {/if}
    </div>
  {:catch}
    <div class="applied">
      <Callout variant="warning" title="The activity could not be read again">
        This page cannot say what Temporal shows now.
      </Callout>
    </div>
  {/await}
{/if}

<style>
  /* The review lays what follows an apply in a wrapping row, so the result takes a row of its own. */
  .applied {
    flex: 1 1 100%;
    min-inline-size: 0;
  }
</style>

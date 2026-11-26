<script lang="ts">
  // What the page shows once a reviewed plan has applied: the operation is read again and the page
  // says what Temporal shows now, because what Temporal shows now does not prove that this
  // request caused it.
  import { Callout, Text } from '@lostgradient/cinder';
  import { untrack } from 'svelte';
  import { operationPhase, phaseLooks } from '../lib/operation-facts.js';
  import type { OperationAction, OperationDescription } from '../operations.js';

  let {
    action,
    current,
    onapplied,
  }: {
    action: OperationAction;
    current: () => OperationDescription | 'gone' | undefined;
    onapplied: () => Promise<void>;
  } = $props();
  // The operation is read again once, when this appears, and never again by a re-render.
  let reading = $state.raw<Promise<void> | undefined>();
  $effect(() => {
    reading = untrack(() => onapplied());
  });

  /** Whether what Temporal shows now is what the action asks for. A delete is settled only when the operation is gone. */
  const settledBy = (
    performed: OperationAction,
    description: OperationDescription,
  ) =>
    performed === 'cancel'
      ? operationPhase(description.info) === 'canceled'
      : performed === 'terminate'
        ? operationPhase(description.info) === 'terminated'
        : false;
</script>

{#if reading !== undefined}
  {#await reading}
    <Text variant="caption" as="p" role="status">
      Reading the operation again.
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
          title="Temporal no longer finds this operation"
        >
          The operation was read again after the apply and is not there.
        </Callout>
      {:else if now === undefined}
        <Callout
          variant="warning"
          title="The operation could not be read again"
        >
          This page cannot say what Temporal shows now.
        </Callout>
      {:else}
        {@const settled = settledBy(action, now)}
        <Callout
          variant={settled ? 'success' : 'warning'}
          title={`Temporal shows ${phaseLooks[operationPhase(now.info)].word}`}
        >
          {#if action === 'delete'}
            The delete may not have taken effect yet.
          {:else if settled}
            That matches what the plan asked for.
          {:else}
            That may not match yet. A handler decides whether to honor a
            cancellation, and other actions can take a moment.
          {/if}
        </Callout>
      {/if}
    </div>
  {:catch}
    <div class="applied">
      <Callout variant="warning" title="The operation could not be read again">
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

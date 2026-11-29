<script lang="ts">
  // What the page shows once a reviewed plan has applied: the run is read again and the page says
  // what Temporal shows now, because what Temporal shows now does not prove that this request caused
  // it. The review stays open through the change (a terminate closes the run it is reviewing), and
  // the page's own panel is not what carries this.
  import { untrack } from 'svelte';
  import { Callout, Link, Text } from '@lostgradient/cinder';
  import { statusWordOf, deriveRunState } from '../../../lib/run/run-state.js';
  import { getActionsModel, type ReviewedAction } from '../model.svelte.js';

  let { performed }: { performed: ReviewedAction } = $props();

  const model = getActionsModel();
  // The run is read again once, when this appears, and never again by a re-render.
  let reading = $state.raw<ReturnType<typeof model.readAgain> | undefined>();
  $effect(() => {
    reading = untrack(() => model.readAgain());
  });

  const wording = (description: Parameters<typeof deriveRunState>[0]) =>
    statusWordOf(deriveRunState(description, undefined));
  const newRun = $derived(model.resetRunId);
  const newRunHref = $derived(
    newRun === undefined ? undefined : model.runHref(newRun),
  );
</script>

{#if reading !== undefined}
  {#await reading}
    <Text variant="caption" as="p" role="status">Reading the run again.</Text>
  {:then now}
    <div
      class="applied"
      role="status"
      data-after-apply={model.runGone ? 'gone' : 'present'}
    >
      {#if model.runGone}
        <Callout
          variant={performed === 'delete' ? 'success' : 'warning'}
          title="Temporal no longer finds this run"
        >
          The run was read again after the apply and is not there.
        </Callout>
      {:else if now === undefined}
        <Callout variant="warning" title="The run could not be read again">
          This page cannot say what Temporal shows now.
        </Callout>
      {:else if performed === 'reset'}
        <Callout
          variant={newRun === undefined ? 'warning' : 'success'}
          title={newRun === undefined
            ? 'Temporal does not name a new run yet'
            : 'Temporal names the new run this reset started'}
        >
          {#if newRun === undefined}
            The reset may not have taken effect yet.
          {:else}
            The new run is <code>…{newRun.slice(-6)}</code>.
          {/if}
          {#snippet action()}
            {#if newRunHref}<Link variant="more" href={newRunHref}>
                Open the new run
              </Link>{/if}
          {/snippet}
        </Callout>
      {:else}
        {@const settled =
          performed === 'terminate'
            ? now.status === 'terminated'
            : performed === 'cancel'
              ? now.status === 'canceled'
              : false}
        <Callout
          variant={settled ? 'success' : 'warning'}
          title={`Temporal shows ${wording(now)}`}
        >
          {#if performed === 'delete'}
            The delete may not have taken effect yet.
          {:else if settled}
            That matches what the plan asked for.
          {:else if performed === 'cancel'}
            A cancellation is a request: the run stays open until its code
            decides to stop.
          {:else}
            That may not match yet. Other actions can take a moment.
          {/if}
        </Callout>
      {/if}
      {#if model.journalHref}
        <div class="follow">
          <Link variant="more" href={model.journalHref}>
            See it in the command journal
          </Link>
        </div>
      {/if}
    </div>
  {:catch}
    <div class="applied">
      <Callout variant="warning" title="The run could not be read again">
        This page cannot say what Temporal shows now.
      </Callout>
    </div>
  {/await}
{/if}

<style>
  .applied {
    flex: 1 1 100%;
    min-inline-size: 0;
    display: grid;
    gap: var(--cinder-space-3);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

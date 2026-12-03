<script lang="ts">
  // Cancel, terminate and delete: one sentence of what the action does, and the button that opens
  // its review. A run whose state rules the action out says why in one sentence and offers nothing.
  import { Text } from '@lostgradient/cinder';
  import ReviewOpener from '../../../components/review-opener.svelte';
  import { getActionsModel, type ReviewedAction } from '../model.svelte.js';

  let { action }: { action: Exclude<ReviewedAction, 'reset'> } = $props();

  const model = getActionsModel();
  const closed = $derived(model.closed);

  const copy = $derived(
    {
      cancel: {
        unavailable: 'There is nothing left to cancel.',
        label: 'Review cancellation',
        active: 'Cancellation under review',
        variant: 'primary' as const,
      },
      terminate: {
        unavailable: 'There is nothing left to terminate.',
        label: 'Review termination',
        active: 'Termination under review',
        variant: 'danger' as const,
      },
      delete: {
        unavailable:
          'Temporal deletes only a closed run. Cancel or terminate it first, or wait for it to finish.',
        label: 'Review deletion',
        active: 'Deletion under review',
        variant: 'danger' as const,
      },
    }[action],
  );
  const unavailable = $derived(action === 'delete' ? !closed : closed);
</script>

{#if unavailable}
  <Text>{copy.unavailable}</Text>
{:else}
  {#if action === 'cancel'}
    <Text>
      Cancellation is a request the workflow sees as an error at its next await.
      Its code can clean up, compensate, or ignore it.{model.workers ===
      'polling'
        ? ''
        : ' With no worker polling, it is recorded now and acted on once one picks up the workflow task.'}
    </Text>
  {:else if action === 'terminate'}
    <Text>
      Terminate closes the run immediately, with or without a worker. The
      workflow's code gets no chance to clean up, so open activities and child
      workflows are left to their own timeouts and parent-close policies.
    </Text>
  {:else}
    <Text>
      Deleting removes this exact run and its history. Other runs of the same
      workflow are kept. Export the history first if you may need to replay it.
    </Text>
  {/if}
  <div>
    <ReviewOpener
      variant={copy.variant}
      size="md"
      label={copy.label}
      active={model.review?.action === action}
      activeLabel={copy.active}
      onclick={() => model.openReview(action)}
    />
  </div>
{/if}

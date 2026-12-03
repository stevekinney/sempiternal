<script lang="ts">
  // The page's body: the list of actions and the panel of the chosen one. The loaded page and its
  // placeholder both draw this, so the placeholder is the loaded page's own markup, held in its own
  // metrics with a skeleton laid over each block, and nothing moves when the reads arrive.
  import { Skeleton } from '@lostgradient/cinder';
  import '../../../page-layout.css';
  import { getActionsModel } from '../model.svelte.js';
  import ActionList from './action-list.svelte';
  import ActionPanel from './action-panel.svelte';
  import ReviewHost from './review-host.svelte';

  let { covered = false }: { covered?: boolean } = $props();

  const model = getActionsModel();
  const review = $derived(model.review);
</script>

<div
  class="page-layout"
  data-run-actions={covered ? undefined : ''}
  data-actions-covered={covered || undefined}
>
  <div class="workspace">
    <div class="block" data-shape-block="list">
      <div
        class:held={covered}
        inert={covered}
        aria-hidden={covered || undefined}
      >
        <ActionList />
      </div>
      {#if covered}<div class="cover">
          <Skeleton height="100%" width="100%" />
        </div>{/if}
    </div>
    <div class="block" data-shape-block="panel">
      <div
        class:held={covered}
        inert={covered}
        aria-hidden={covered || undefined}
      >
        <ActionPanel />
      </div>
      {#if covered}<div class="cover">
          <Skeleton height="100%" width="100%" />
        </div>{/if}
    </div>
  </div>
  {#if review !== undefined && !covered}
    {#key review.requestId}
      <ReviewHost {review} />
    {/key}
  {/if}
</div>

<style>
  .workspace {
    display: grid;
    grid-template-columns: minmax(0, 15rem) minmax(0, 1fr);
    gap: var(--cinder-space-7);
    align-items: start;
  }
  .block {
    position: relative;
    min-inline-size: 0;
  }
  .held {
    visibility: hidden;
  }
  .cover {
    position: absolute;
    inset: 0;
  }
  @media (max-width: 699px) {
    .workspace {
      grid-template-columns: minmax(0, 1fr);
      gap: var(--cinder-space-5);
    }
  }
</style>

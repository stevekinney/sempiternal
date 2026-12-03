<script lang="ts">
  // A record opened from a list: a panel beside the list on a wide screen, a panel over the list's
  // end on a tablet or laptop, and a bottom sheet on a phone. Beside the list it leaves the list whole
  // (the page makes room, see app.svelte); over it, it moves nothing, so opening it never reflows
  // the page behind it, and the list's first columns stay clickable to move to another record. It closes with an X, and the row that opened it stays marked in the list.
  import type { Snippet } from 'svelte';
  import { Button, Drawer } from '@lostgradient/cinder';
  import { reviewPanel } from './plan-review.svelte';

  let { open = $bindable(true), title, label, onclose, children }: { open?: boolean; onclose?: () => void; /** The heading, with any identifier in code. */ title: Snippet; label: string; children: Snippet } = $props();
  let phone = $state(false);
  let medium = $state(false);
  $effect(() => {
    const media = matchMedia('(max-width: 899px)');
    const wide = matchMedia('(max-width: 1499px)');
    const sync = () => {
      phone = media.matches;
      medium = wide.matches;
    };
    sync();
    media.addEventListener('change', sync);
    wide.addEventListener('change', sync);
    return () => {
      media.removeEventListener('change', sync);
      wide.removeEventListener('change', sync);
    };
  });
  $effect(() => {
    if (!open) onclose?.();
  });
  // Only a panel beside the list asks the page to make room.
  $effect(() => {
    reviewPanel.open = open && !phone && !medium;
    return () => (reviewPanel.open = false);
  });
</script>

<Drawer bind:open title={label} ariaLabelledby="side-drawer-title" placement={phone ? 'bottom' : 'right'} modal={phone} size="md" class="side-drawer">
  {#snippet header()}
    <div class="head">
      <h2 id="side-drawer-title">{@render title()}</h2>
      <Button iconOnly variant="ghost" size="sm" label="Close" onclick={() => (open = false)}>
        {#snippet leadingIcon()}<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>{/snippet}
      </Button>
    </div>
  {/snippet}
  <div class="body">{@render children()}</div>
</Drawer>

<style>
  :global(.side-drawer .cinder-drawer__panel[data-cinder-placement='bottom']) { width: 100%; max-width: 100vw; }
  .head { display: flex; gap: var(--cinder-space-3); align-items: flex-start; justify-content: space-between; min-inline-size: 0; inline-size: 100%; }
  .head h2 { flex: 1 1 0; }
  .head :global(.cinder-button) { flex: none; }
  :global(.side-drawer .cinder-drawer__panel .cinder-drawer__header) { padding: var(--cinder-space-5); padding-block-end: var(--cinder-space-2); }
  /* A detail sits on the normal surface, as a card does, not on a tinted region (design rule, master and detail).
     Cinder paints a side panel on the inset surface; the prototype sets the raised one for every record panel. */
  :global(.side-drawer .cinder-drawer__panel) { background: var(--cinder-surface-raised); }
  /* The first row of the body starts one small step under the title, not a row's padding under it. */
  .body :global(.cinder-description-list__row:first-child) { padding-block-start: 0; }
  :global(.side-drawer .cinder-drawer__close) { display: none; }
  :global(.side-drawer .cinder-drawer__body:focus), :global(.side-drawer .cinder-drawer__body:focus-visible) { outline: none; box-shadow: none; }
  :global(.side-drawer .cinder-drawer__header) { justify-content: flex-start; }
  h2 { margin: 0; font-size: var(--cinder-text-lg); font-weight: 600; overflow-wrap: anywhere; min-inline-size: 0; }
  .body { display: grid; gap: var(--cinder-space-4); min-inline-size: 0; }
</style>

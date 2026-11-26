<script lang="ts">
  import { Drawer, Toggle } from '@lostgradient/cinder';
  import PageNavigation from './page-navigation.svelte';
  import type { NavigationModel } from '../navigation';

  type Props = {
    open: boolean;
    model: NavigationModel;
    showNotes: boolean;
    triggerRef?: HTMLElement | null;
  };
  let { open = $bindable(), model, showNotes = $bindable(), triggerRef = null }: Props = $props();
</script>

<!-- A page link closes the drawer, so the page it opens is what the person sees. -->
<Drawer bind:open title="Pages" placement="left" size="md" {triggerRef} closeIconLabel="Close navigation">
  <div class="drawer-body" role="presentation" onclick={(event) => { if ((event.target as Element).closest('a')) open = false; }}>
    <PageNavigation {model} />
  </div>
  {#snippet footer()}
    <div class="footer-start"><Toggle id="design-notes-drawer" label="Design notes" bind:checked={showNotes} /></div>
  {/snippet}
</Drawer>

<style>
  /* Cinder's footer packs its content to the end; the setting belongs on the same edge as the rows. */
  .footer-start {
    margin-inline-end: auto;
  }
  .drawer-body {
    min-inline-size: 0;
  }
</style>

<script lang="ts">
  // The loading state of a page that is one thing, not a list: its real heading, then blocks where
  // its sections go. It reserves the frame a person sees first; a tail that grows below it moves nothing. It follows Cinder's loading rules in full: a still-
  // loading line after ten seconds, with a way to stop waiting.
  import { PageHeader, Skeleton } from '@lostgradient/cinder';
  import { prototype } from '../state.svelte';
  let { title }: { title: string } = $props();
</script>

<div class="page">
  <!-- The page's name is known before its data is, so the heading is real and keeps its place: the page has a title for assistive technology and nothing under it moves. -->
  <PageHeader headingLevel={1} {title} />
  <Skeleton stillLoadingAfter={10000} stillLoadingLabel={`Still loading ${title}. This is taking longer than usual.`} onCancel={() => (prototype.example = 'loaded')}>
    <Skeleton holdsStatusLine lines={2} width="min(34rem, 100%)" />
    <Skeleton variant="card" lines={4} />
    <Skeleton variant="card" lines={3} />
  </Skeleton>
</div>

<style>
  .page { display: grid; gap: var(--cinder-space-5); }
  .page :global(.cinder-skeleton-group) { display: grid; gap: var(--cinder-space-5); }
</style>

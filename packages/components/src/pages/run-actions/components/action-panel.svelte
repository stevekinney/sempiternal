<script lang="ts">
  // The panel of the chosen action: its name and what it does, why this connection holds it back if
  // it does, and then the action itself. A held-back action draws only that reason: nothing here would
  // be sent. An action the run's state rules out draws only that, and no sentence about the
  // connection beside it.
  import { Text } from '@lostgradient/cinder';
  import CapabilityReason from '../../../components/capability-reason.svelte';
  import { reviewedActions } from '../lib/actions.js';
  import { getActionsModel } from '../model.svelte.js';
  import ExportPanel from './export-panel.svelte';
  import PausePanel from './pause-panel.svelte';
  import ResetPanel from './reset-panel.svelte';
  import ReviewedPanel from './reviewed-panel.svelte';
  import VersionPanel from './version-panel.svelte';

  const model = getActionsModel();
  const chosen = $derived(model.chosen);
  const held = $derived(chosen.held !== null);
  const kind = $derived(model.panelKind);
  const operation = $derived(model.panelOperation);
  // A report that is simply available says nothing, so it draws nothing (not even an empty group
  // that would add a gap of its own).
  const reasonShown = $derived(
    chosen.id !== 'export' &&
      chosen.available &&
      kind !== undefined &&
      kind !== 'available' &&
      operation !== undefined,
  );
</script>

<section
  class="panel"
  aria-labelledby="action-title"
  data-action-panel={chosen.id}
>
  <header class="panel-head">
    <Text variant="h3" as="h2" id="action-title">{chosen.title}</Text>
    <Text variant="caption" as="p">{chosen.description}.</Text>
  </header>

  {#if reasonShown && kind !== undefined && operation !== undefined}
    <CapabilityReason
      {kind}
      {operation}
      viaPlan={reviewedActions.has(chosen.id)}
      consequence={chosen.id === 'pause' && model.paused
        ? 'The run stays paused.'
        : undefined}
    />
  {/if}

  {#if chosen.id === 'pause'}
    <!-- Resume ships with Pause. A closed run has neither, and says only that. -->
    {#if model.closed}
      <Text>A closed run has no workflow tasks left to hold.</Text>
    {:else}
      <PausePanel {held} />
    {/if}
  {:else if held}
    <!-- The reason above is the whole panel. -->
  {:else if chosen.id === 'reset'}
    <ResetPanel />
  {:else if chosen.id === 'version'}
    {#if model.closed}
      <Text>A closed run's version cannot change.</Text>
    {:else}
      <VersionPanel />
    {/if}
  {:else if chosen.id === 'export'}
    <ExportPanel />
  {:else}
    <ReviewedPanel action={chosen.id} />
  {/if}
</section>

<style>
  .panel {
    display: grid;
    gap: var(--cinder-space-5);
    min-inline-size: 0;
  }
  .panel-head {
    display: grid;
    gap: var(--cinder-space-1);
  }
</style>

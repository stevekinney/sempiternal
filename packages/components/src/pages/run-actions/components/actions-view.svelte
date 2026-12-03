<script lang="ts">
  // One run's Actions: the model is made here, for the run in the address, and the body is drawn
  // covered until every read that decides its shape has answered.
  import { untrack } from 'svelte';
  import { getTemporalTransport } from 'temporal-svelte';
  import { getRunContext } from '../../../components/run/run-reading.svelte.js';
  import { getTemporalUiHost } from '../../../host/context.js';
  import { createActionsModel, setActionsModel } from '../model.svelte.js';
  import ActionsBody from './actions-body.svelte';
  import { VisuallyHidden } from '@lostgradient/cinder';

  const model = createActionsModel({
    run: getRunContext(),
    transport: getTemporalTransport(),
    host: getTemporalUiHost(),
  });
  setActionsModel(model);
  // The reads start once and stop when the view goes: nothing the model reads restarts them.
  $effect(() => untrack(() => model.activate()));
</script>

{#if model.drawn}
  <ActionsBody />
{:else}
  <div data-actions-loading aria-busy="true">
    <ActionsBody covered />
    <!-- Last, so it takes no part in the column's rhythm. -->
    <VisuallyHidden>Loading actions</VisuallyHidden>
  </div>
{/if}

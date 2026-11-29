<script lang="ts">
  // What can be done to a run: reset it to an earlier point, change the worker version it runs on,
  // request its cancellation, terminate it, delete it once closed, pause it and resume it, and export
  // its History. One action is open at a time (`?action=` says which). Reset, cancel, terminate and
  // delete go through a reviewed plan, or through the host's direct path where the host allows one;
  // pause, resume and the version change are direct commands, each with a read-back from the run's
  // own description. Every call is asked of the host first, and a call it holds back says why in place
  // of the control. Changing a run's priority is not here: the design draws no control for it.
  import { getRunContext } from '../../components/run/run-reading.svelte.js';
  import ReadFailure from '../../components/read-failure.svelte';
  import ActionsView from './components/actions-view.svelte';

  const run = getRunContext();
  const reading = $derived(run().reading);
  // A tab that is kept when the address moves to another run starts that run with nothing of the
  // last one's: the view is made again for each run.
  const runId = $derived(run().runId);
</script>

{#if reading.initialError}
  <ReadFailure
    error={reading.initialError}
    heading="The run"
    onretry={() => void reading.refresh().catch(() => undefined)}
  />
{:else}
  {#key runId}
    <ActionsView />
  {/key}
{/if}

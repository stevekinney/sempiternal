<script lang="ts">
  // The prototype's choice of how the run looks to the host: open with a worker polling, open with none,
  // or closed. A real host reports this; it is never a choice an operator makes, so it lives in the
  // example controls (see example-controls.svelte), and the address can name it with `scenario`.
  import { Segment, SegmentedControl } from '@lostgradient/cinder';
  import ExampleControls from './example-controls.svelte';
  import { prototype } from '../state.svelte';

  let { id = 'run-scenario' }: { id?: string } = $props();
</script>

<ExampleControls>
  <SegmentedControl {id} label="Show the run as" bind:value={prototype.scenario}>
    <Segment value="open-polling">Open, a worker polling</Segment>
    <Segment value="open-no-worker">Open, no worker</Segment>
    <Segment value="closed">Closed</Segment>
  </SegmentedControl>
</ExampleControls>

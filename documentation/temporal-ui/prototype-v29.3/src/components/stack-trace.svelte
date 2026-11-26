<script lang="ts">
  // `workflow.stack-trace` is a Query, so it needs a worker to run the workflow's code. The state it
  // returns is observed, with the stack, or rejected, with the worker's own refusal. This section
  // does its own job only: the worker situation is the page's one warning, so here the disabled
  // button carries its reason in a sentence beside it.
  import { Button, Callout, CodeBlock, Section, Segment, SegmentedControl, Text } from '@lostgradient/cinder';
  import { stackTraceText } from '../sample-observations';
  import { prototype } from '../state.svelte';

  let mode = $state('standard');
  let asked = $state<'standard' | 'enhanced' | null>(null);
  const canAsk = $derived(prototype.scenario === 'open-polling');
  // A changed mode or worker situation makes the last answer stale, so it is cleared.
  $effect(() => {
    void mode;
    void prototype.scenario;
    asked = null;
  });
</script>

<Section title="Where the code is waiting" level={2} description="A Query: the worker reports where each coroutine is stopped. It leaves no event in the history.">
  <div class="stack">
    <SegmentedControl id="stack-mode" label="Stack trace mode" bind:value={mode}>
      <Segment value="standard">Standard</Segment>
      <Segment value="enhanced">Enhanced</Segment>
    </SegmentedControl>
    <div class="ask">
      <Button variant="primary" label={`Read the ${mode} stack trace`} disabled={!canAsk} onclick={() => (asked = mode as 'standard' | 'enhanced')} />
      {#if !canAsk}<Text variant="caption" as="span">No worker is polling, so the Query cannot run.</Text>{/if}
    </div>
    <div class="outcome" aria-live="polite">
      {#if asked === 'standard'}
        <CodeBlock code={stackTraceText.standard} language="text" />
        <Text variant="caption">Query <code>__stack_trace</code>, answered by a worker on build <code>2026.11.20</code>.</Text>
      {:else if asked === 'enhanced'}
        <Callout variant="warning" title="The worker rejected the enhanced stack trace">
          {stackTraceText.rejected.enhanced} The standard stack trace may still work.
        </Callout>
      {/if}
    </div>
  </div>
</Section>

<style>
  .stack { display: grid; gap: var(--cinder-space-4); }
  .ask { display: flex; flex-wrap: wrap; gap: var(--cinder-space-3); align-items: center; }
  .outcome { display: grid; gap: var(--cinder-space-2); min-inline-size: 0; }
  .outcome:empty { display: none; }
</style>

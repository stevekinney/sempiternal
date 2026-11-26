<script lang="ts">
  // `workflow.stack-trace` is a Query, so it needs a worker to run the workflow's code, and it goes
  // out only when the person presses the button. The answer is the stack the worker reports, or a
  // refusal: the worker's own (it does not support the enhanced trace), or the server's (the run's
  // status does not take a Query). This section does its own job only. The worker situation is the
  // page's one warning under the headline, so here the disabled button carries a short reason.
  import {
    Button,
    Callout,
    CodeBlock,
    Section,
    Segment,
    SegmentedControl,
    Text,
  } from '@lostgradient/cinder';
  import { getTemporalTransport } from 'temporal-svelte';
  import {
    TemporalOperationError,
    type OperationError,
    type WorkflowExecution,
  } from 'temporal-web';
  import { textOfPayloads } from '../../lib/run/payload-text.js';
  import {
    readStackTrace,
    type StackTraceReading,
  } from '../../lib/run/operations.js';
  import ReadFailure from '../read-failure.svelte';

  let { execution, canAsk }: { execution: WorkflowExecution; canAsk: boolean } =
    $props();

  const transport = getTemporalTransport();
  let mode = $state<'standard' | 'enhanced'>('standard');
  type Outcome =
    | { state: 'idle' }
    | { state: 'reading' }
    | {
        state: 'answered';
        mode: 'standard' | 'enhanced';
        reading: StackTraceReading;
      }
    | { state: 'failed'; mode: 'standard' | 'enhanced'; error: OperationError };
  let outcome = $state.raw<Outcome>({ state: 'idle' });
  let generation = 0;

  // A changed mode or worker situation makes the last answer stale, so it is cleared.
  $effect(() => {
    void mode;
    void canAsk;
    generation += 1;
    outcome = { state: 'idle' };
  });

  async function ask() {
    const asked = mode;
    const mine = ++generation;
    outcome = { state: 'reading' };
    try {
      const reading = await transport().execute(readStackTrace, {
        execution,
        mode: asked,
      });
      if (mine === generation)
        outcome = { state: 'answered', mode: asked, reading };
    } catch (error) {
      if (mine !== generation) return;
      outcome = {
        state: 'failed',
        mode: asked,
        error:
          error instanceof TemporalOperationError
            ? error.detail
            : {
                operationId: readStackTrace.descriptor.id,
                code: 'INTERNAL',
                message: 'The request could not be completed.',
                retry: 'unknown',
                outcome: 'not-dispatched',
              },
      };
    }
  }

  const answer = $derived(
    outcome.state === 'answered' && outcome.reading.state === 'observed'
      ? textOfPayloads(outcome.reading.result)
      : undefined,
  );
</script>

<Section
  title="Where the code is waiting"
  level={2}
  description="A Query: the worker says where its code is stopped. It adds no event."
>
  <div class="stack" data-stack-trace>
    <SegmentedControl
      id="stack-mode"
      label="Stack trace mode"
      bind:value={mode}
    >
      <Segment value="standard">Standard</Segment>
      <Segment value="enhanced">Enhanced</Segment>
    </SegmentedControl>
    <div class="ask">
      <Button
        variant="primary"
        label={`Read the ${mode} stack trace`}
        disabled={!canAsk || outcome.state === 'reading'}
        onclick={() => void ask()}
      />
      {#if !canAsk}
        <Text variant="caption" as="span">
          No worker is polling, so the Query cannot run.
        </Text>
      {/if}
    </div>
    <div class="outcome" aria-live="polite">
      {#if outcome.state === 'answered' && answer !== undefined}
        {#if answer.state === 'text'}
          <CodeBlock code={answer.text} language="text" />
          <Text variant="caption">
            Query <code>{outcome.reading.queryName}</code>, answered by a
            worker.
          </Text>
        {:else if answer.state === 'encoded'}
          <Callout
            variant="neutral"
            title="The worker answered in an encoding this page does not read"
          >
            The answer is {answer.bytes}
            {answer.bytes === 1 ? 'byte' : 'bytes'} of
            <code>{answer.encoding}</code>.
          </Callout>
        {:else}
          <Text>The worker answered with no stack.</Text>
        {/if}
      {:else if outcome.state === 'answered'}
        <Callout
          variant="warning"
          title={`The server rejected the ${outcome.mode} stack trace`}
        >
          The run's status does not take a Query, so no worker was asked.
        </Callout>
      {:else if outcome.state === 'failed'}
        <ReadFailure
          error={outcome.error}
          heading={`The ${outcome.mode} stack trace`}
          onretry={() => void ask()}
        />
        {#if outcome.mode === 'enhanced' && outcome.error.code !== 'FORBIDDEN'}
          <Text variant="caption">
            The standard stack trace may still work.
          </Text>
        {/if}
      {/if}
    </div>
  </div>
</Section>

<style>
  .stack {
    display: grid;
    gap: var(--cinder-space-4);
  }
  /* The button and the reason it cannot run are one control: the reason is its description, so it
     sits a small step under the button and not beside it. */
  .ask {
    display: grid;
    justify-items: start;
    gap: var(--cinder-space-2);
  }
  .outcome {
    display: grid;
    gap: var(--cinder-space-2);
    min-inline-size: 0;
  }
  .outcome:empty {
    display: none;
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

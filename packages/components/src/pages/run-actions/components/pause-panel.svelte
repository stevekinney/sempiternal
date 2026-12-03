<script lang="ts">
  // Pause and Resume: one row that is Pause while the run runs and Resume once it is paused. Each is
  // its own call with its own report from the host, and each sends one command and walks it as steps
  // ending in what Describe shows. The steps of the command that just changed the run stay on screen
  // under the name it was sent as, below the button that now undoes it.
  import { Button, Link, Text } from '@lostgradient/cinder';
  import { getActionsModel } from '../model.svelte.js';
  import { stepsOf, type Pipeline } from '../resources/pipeline.svelte.js';
  import { pauseWorkflow, resumeWorkflow } from '../operations.js';
  import PipelineSteps from './pipeline-steps.svelte';
  import Refusal from './refusal.svelte';
  import UnknownOutcome from './unknown-outcome.svelte';

  /** The connection holds the call back, so there is nothing to send and only a command that already ran is shown. */
  let { held }: { held: boolean } = $props();

  const model = getActionsModel();
  const verb = $derived<'pause' | 'resume'>(model.paused ? 'resume' : 'pause');
  const pipelineOf = (name: 'pause' | 'resume') =>
    name === 'pause' ? model.pausePipeline : model.resumePipeline;
  const current = $derived(pipelineOf(verb));
  const lastVerb = $derived(model.lastVerb);
  const previous = $derived(
    lastVerb !== undefined && lastVerb !== verb
      ? pipelineOf(lastVerb)
      : undefined,
  );
  const stepsFor = (name: 'pause' | 'resume', pipeline: Pipeline) =>
    stepsOf(pipeline.phase, {
      preflight: `The connection reports \`${(name === 'pause' ? pauseWorkflow : resumeWorkflow).descriptor.id}\` as available`,
      verify: name === 'pause' ? 'Seen as paused' : 'Seen as running',
      verifyDescription:
        name === 'pause'
          ? 'Describe shows the run paused'
          : 'Describe shows the run no longer paused',
    });
</script>

{#snippet progress(name: 'pause' | 'resume', pipeline: Pipeline)}
  <div class="step" data-command-progress={name}>
    <PipelineSteps
      steps={stepsFor(name, pipeline)}
      label={name === 'pause' ? 'Pause progress' : 'Resume progress'}
      phase={pipeline.phase}
    />
    {#if pipeline.phase === 'unknown' && pipeline.error}
      <UnknownOutcome
        what={name === 'pause' ? 'The pause' : 'The resume'}
        code={pipeline.error.code}
        journalHref={model.journalHref}
      />
    {:else if model.journalHref}
      <div class="follow">
        <Link variant="more" href={model.journalHref}>
          See it in the command journal
        </Link>
      </div>
    {/if}
  </div>
{/snippet}

{#if !held}
  <Text>
    {verb === 'pause'
      ? "Pausing holds this run's workflow tasks until someone resumes it. The run stays open and keeps its history."
      : 'Resuming lets the workflow tasks that were held run again, as soon as a worker picks them up.'}
  </Text>
  {#if current.shown}
    {@render progress(verb, current)}
  {:else}
    {#if current.phase === 'failed' && current.error}
      <Refusal
        error={current.error}
        what={verb === 'pause' ? 'The pause' : 'The resume'}
      />
    {/if}
    <div>
      <Button
        variant="primary"
        label={verb === 'pause' ? 'Pause this run' : 'Resume this run'}
        onclick={() => void model.sendLifecycle(verb)}
      />
    </div>
  {/if}
{/if}
{#if previous?.shown && lastVerb !== undefined}
  <div class="step" data-command-kept={lastVerb}>
    <Text variant="h4" as="h3">
      {lastVerb === 'pause' ? 'The pause you sent' : 'The resume you sent'}
    </Text>
    {@render progress(lastVerb, previous)}
  </div>
{/if}

<style>
  .step {
    display: grid;
    gap: var(--cinder-space-3);
  }
  .follow {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-5);
    align-items: baseline;
  }
</style>

<script lang="ts">
  // Change the worker version: which build runs the run's next workflow task. The four overrides the
  // gateway takes, the builds the run's deployment lists and who polls each, what changes, and then
  // the command's steps in the place the preview was, so nothing moves down. The read-back is
  // `workflow.describe`: the change is seen when Describe shows it.
  import { untrack } from 'svelte';
  import {
    Badge,
    Button,
    Callout,
    ChoiceGrid,
    Link,
    Text,
  } from '@lostgradient/cinder';
  import ErrorMessage from '../../../components/error-message.svelte';
  import { overrideText } from '../lib/version.js';
  import { getActionsModel } from '../model.svelte.js';
  import { stepsOf } from '../resources/pipeline.svelte.js';
  import PipelineSteps from './pipeline-steps.svelte';
  import Refusal from './refusal.svelte';
  import UnknownOutcome from './unknown-outcome.svelte';

  const model = getActionsModel();
  const versioning = $derived(model.versioning);
  const pipeline = $derived(model.versionPipeline);
  const type = $derived(model.overrideType);
  const preview = $derived(model.preview);
  const needsBuild = $derived(type === 'pinned' || type === 'one-time');
  const noOverride = $derived(versioning?.override.type === 'none');
  const noDeploymentReason =
    'This run reports no deployment, so there is no build to name';
  const builds = $derived(model.builds);
  const target = $derived(preview?.next);
  const steps = $derived(
    stepsOf(pipeline.phase, {
      preflight: `The connection reports \`${model.panelOperation ?? 'the call'}\` as available`,
      accepted:
        'Recorded as a workflow execution options updated event, with your identity',
      verify: 'Seen in Describe',
      verifyDescription:
        type === 'one-time'
          ? `Describe shows the override cleared, which happens once a workflow task runs on \`${target ?? 'the build'}\``
          : 'Describe shows the new override',
      waiting: {
        label: 'Waiting to observe',
        description: `The override clears only when a workflow task runs on \`${target ?? 'the build'}\`, and no worker on that build is polling. The journal keeps this open until one does.`,
      },
    }),
  );
  /** Who polls a build, as the pollers say it: a count, none, or that the pollers do not say. */
  const workersWords = (count: number | undefined) =>
    count === undefined
      ? 'workers not known'
      : count === 0
        ? 'no workers polling'
        : `${count} worker${count === 1 ? '' : 's'} polling`;
  const applyLabel = $derived(
    type === 'clear' ? 'Clear override' : 'Apply override',
  );
  // Nothing to apply: no build is named, or a clear with nothing to clear.
  const cannotApply = $derived(
    (needsBuild && model.chosenBuild === '') ||
      (type === 'clear' && noOverride),
  );
  $effect(() => {
    // A deployment the run does not report offers only the two overrides that name no build.
    if (
      versioning !== undefined &&
      versioning.deployment === undefined &&
      needsBuild
    )
      untrack(() => (model.overrideType = 'auto-upgrade'));
  });
</script>

{#if versioning === undefined}
  <Text>This run has not been described yet.</Text>
{:else}
  <div class="now">
    <Text variant="caption" as="span">Now on</Text>
    {#if versioning.deployment !== undefined}
      <Badge size="sm" monospace>{versioning.deployment}</Badge>
    {/if}
    {#if versioning.buildId !== undefined}
      <Badge size="sm" monospace>{versioning.buildId}</Badge>
    {:else}
      <Badge size="sm">No build reported</Badge>
    {/if}
    {#if versioning.behavior !== undefined}
      <Badge size="sm" variant="info">
        {versioning.behavior === 'pinned' ? 'Pinned' : 'Auto-upgrade'}
      </Badge>
    {/if}
    <Badge size="sm" variant={noOverride ? 'neutral' : 'accent'}>
      {overrideText(versioning)}
    </Badge>
  </div>

  <div class="step">
    <Text variant="h4" as="h3">Change it to</Text>
    <ChoiceGrid
      variant="card"
      columns="responsive"
      minColumnWidth="14rem"
      ariaLabel="Version override"
      bind:value={model.overrideType}
    >
      <ChoiceGrid.Item
        value="one-time"
        disabled={versioning.deployment === undefined}
        description={versioning.deployment === undefined
          ? noDeploymentReason
          : 'Run the next workflow task on a build, then follow its own behavior again'}
      >
        Move once to a build
      </ChoiceGrid.Item>
      <ChoiceGrid.Item
        value="pinned"
        disabled={versioning.deployment === undefined}
        description={versioning.deployment === undefined
          ? noDeploymentReason
          : 'Stay on one build until it closes, whatever the deployment routes'}
      >
        Pin to a build
      </ChoiceGrid.Item>
      <ChoiceGrid.Item
        value="auto-upgrade"
        description="Follow whichever build is current, on every workflow task"
      >
        Upgrade automatically
      </ChoiceGrid.Item>
      <ChoiceGrid.Item
        value="clear"
        disabled={noOverride}
        description={noOverride
          ? 'No override is set'
          : 'Go back to the behavior the worker declared'}
      >
        Clear the override
      </ChoiceGrid.Item>
    </ChoiceGrid>
  </div>

  {#if needsBuild}
    <div class="step" data-version-builds>
      <Text variant="h4" as="h3">Build</Text>
      {#if model.buildsFailure !== undefined}
        <Callout variant="warning" title="The builds could not be read">
          <ErrorMessage
            message={model.buildsFailure.message}
            code={model.buildsFailure.code}
          />
        </Callout>
      {:else if builds.length === 0}
        <Text variant="caption" as="p">
          This deployment lists no build that is still serving.
        </Text>
      {:else}
        <ChoiceGrid
          variant="card"
          columns="responsive"
          minColumnWidth="11rem"
          ariaLabel="Build"
          bind:value={model.chosenBuild}
        >
          {#each builds as item (item.build)}
            <ChoiceGrid.Item
              value={item.build}
              description={`${item.status.charAt(0).toUpperCase()}${item.status.slice(1)}, ${workersWords(model.workersOn(item.build))}`}
            >
              <code>{item.build}</code>
            </ChoiceGrid.Item>
          {/each}
        </ChoiceGrid>
      {/if}
    </div>
  {/if}

  <!-- The preview and its caution give way to the progress in the same place, so nothing moves down. -->
  {#if pipeline.shown}
    <div class="step" data-version-progress>
      <PipelineSteps
        {steps}
        label="Version change progress"
        phase={pipeline.phase}
      />
      {#if pipeline.phase === 'unknown' && pipeline.error}
        <UnknownOutcome
          what="The version change"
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
  {:else if preview !== undefined}
    <div class="step" data-version-preview>
      <Text variant="h4" as="h3">What changes</Text>
      <div class="before-after">
        <div class="side">
          <Text variant="caption" as="span">Next workflow task now</Text>
          <Badge size="md" monospace>
            {versioning.buildId ?? 'not reported'}
          </Badge>
        </div>
        <span class="arrow" aria-hidden="true">→</span>
        <div class="side">
          <Text variant="caption" as="span">After this change</Text>
          <Badge
            size="md"
            monospace
            variant={model.changesBuild ? 'accent' : 'neutral'}
          >
            {preview.next ?? 'not known'}
          </Badge>
        </div>
      </div>
      <Text>{preview.after}</Text>
    </div>
    {#if model.changesBuild && model.targetPoll === 'unpolled'}
      <Callout variant="warning" title="No worker on that build is polling">
        The run's next workflow task waits in the queue until a worker on <code>
          {preview.next}
        </code>
        picks it up.{type === 'one-time'
          ? ' A one-time move stays set until then, so Temporal cannot show it cleared yet.'
          : ''}
      </Callout>
    {:else if model.changesBuild}
      <Text variant="caption" as="p" data-version-caution>
        Replay the history on <code>{preview.next}</code> first. If the workflow code
        changed between builds without a patch, the next workflow task fails as nondeterministic.
      </Text>
    {/if}
    {#if pipeline.phase === 'failed' && pipeline.error}
      <Refusal error={pipeline.error} what="The version change" />
    {/if}
    <div>
      <Button
        variant="primary"
        label={applyLabel}
        disabled={cannotApply}
        onclick={() => void pipeline.start()}
      />
    </div>
  {/if}
{/if}

<style>
  .step {
    display: grid;
    gap: var(--cinder-space-3);
  }
  .now {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
  }
  .follow {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2) var(--cinder-space-5);
    align-items: baseline;
  }
  .before-after {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-4);
    align-items: center;
  }
  .side {
    display: grid;
    gap: var(--cinder-space-1);
    justify-items: start;
  }
  .arrow {
    font-size: 1.25em;
    color: var(--cinder-text-muted);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>

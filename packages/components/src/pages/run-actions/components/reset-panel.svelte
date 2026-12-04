<script lang="ts">
  // Reset: choose a Workflow Task boundary, see what the new run keeps and runs again, then prepare
  // a plan. The reset points come from `workflow.reset-points`, ten History events at a time, and
  // what runs again comes from the History this page has read. The reviewed plan itself is the
  // review drawer, opened from here and drawn by the page.
  import {
    Badge,
    Button,
    Callout,
    ChoiceGrid,
    FormField,
    Input,
    Text,
  } from '@lostgradient/cinder';
  import ErrorMessage from '../../../components/error-message.svelte';
  import ReviewOpener from '../../../components/review-opener.svelte';
  import { aroundPoint, rerunWord } from '../lib/reset.js';
  import { getActionsModel } from '../model.svelte.js';

  const model = getActionsModel();
  // Until the first reset points have answered, the panel holds the shape a run commonly has (two
  // workflow tasks, each a point, and the work after them), hidden under the placeholder's
  // skeleton, so the panel is as tall when the points arrive as it was while they were read. The
  // words are never visible, and nothing here can be pressed.
  const settled = $derived(model.points.settled);
  const header = (eventId: string, type: string) => ({
    eventId,
    type,
    eventType: 6,
  });
  const placeholderPoints = [
    {
      boundary: header('3', 'workflow-task-started'),
      previous: header('2', 'workflow-task-scheduled'),
      next: header('4', 'workflow-task-completed'),
    },
    {
      boundary: header('4', 'workflow-task-completed'),
      previous: header('3', 'workflow-task-started'),
      next: header('5', 'activity-task-scheduled'),
    },
    {
      boundary: header('9', 'workflow-task-started'),
      previous: header('8', 'workflow-task-scheduled'),
      next: header('10', 'workflow-task-completed'),
    },
    {
      boundary: header('10', 'workflow-task-completed'),
      previous: header('9', 'workflow-task-started'),
    },
  ];
  const placeholderEffects = {
    kept: 2,
    rerun: [
      { kind: 'activity' as const, name: 'Activity one' },
      { kind: 'activity' as const, name: 'Activity two' },
      { kind: 'timer' as const, name: 'Timer' },
    ],
  };
  let placeholderChoice = $state('3');
  const points = $derived(settled ? model.points.points : placeholderPoints);
  const effects = $derived(settled ? model.effects : placeholderEffects);
  const shown = $derived(settled ? model.point !== undefined : true);
  const sentence = (type: string) => {
    const words = type.replace(/-/g, ' ');
    return words.charAt(0).toUpperCase() + words.slice(1);
  };
  const lookupResult = $derived(model.lookupResult);
</script>

<div class="step">
  <Text variant="h4" as="h3">Start again after</Text>
  {#if points.length > 0}
    <ChoiceGrid
      variant="card"
      columns="responsive"
      minColumnWidth="13rem"
      ariaLabel="Reset point"
      bind:value={
        () => (settled ? model.eventId : placeholderChoice),
        (next) => {
          if (settled) model.eventId = next;
          else placeholderChoice = next;
        }
      }
    >
      {#each points as item (item.boundary.eventId)}
        <ChoiceGrid.Item
          value={item.boundary.eventId}
          description={aroundPoint(item) || undefined}
        >
          Event #{item.boundary.eventId}
          {sentence(item.boundary.type)}
        </ChoiceGrid.Item>
      {/each}
    </ChoiceGrid>
  {:else if model.points.error === undefined}
    <Text variant="caption" as="p">
      {model.points.hasMore
        ? 'No reset point on the first page of this history.'
        : model.closed
          ? 'This run has no reset point: no workflow task started before it closed.'
          : 'This run has no reset point: no workflow task has started yet.'}
    </Text>
  {/if}
  {#if model.points.error !== undefined}
    <div data-reset-points-failure={model.points.error.code}>
      <Callout variant="warning" title="Reset points could not be read">
        <ErrorMessage
          message={model.points.error.message}
          code={model.points.error.code}
        />
      </Callout>
    </div>
  {/if}
  {#if settled ? model.points.hasMore : true}
    <div>
      <Button
        variant="ghost-accent"
        size="sm"
        flush
        label="Load later reset points"
        disabled={model.points.loading}
        onclick={() => void model.points.loadMore()}
      />
    </div>
  {/if}
  {#if points.length > 0 || model.points.hasMore}
    <form
      class="lookup"
      onsubmit={(event) => {
        event.preventDefault();
        void model.checkEvent();
      }}
    >
      <div class="field">
        <FormField
          id="reset-event"
          label="Or check an Event ID"
          error={lookupResult && !lookupResult.ok
            ? lookupResult.text
            : undefined}
        >
          <Input id="reset-event" bind:value={model.lookup} placeholder="5" />
        </FormField>
      </div>
      <Button type="submit" variant="secondary" label="Check event" />
    </form>
    {#if lookupResult?.ok}
      <Text variant="caption" as="p">{lookupResult.text}</Text>
    {/if}
  {/if}
</div>

{#if shown && effects !== undefined}
  <div class="step" data-reset-effects>
    <Text variant="h4" as="h3">What the reset does</Text>
    <dl class="effects">
      <div data-effect="kept">
        <dt>Keeps</dt>
        <dd>
          <strong>{effects.kept}</strong>
          {#if settled ? model.historyComplete : true}of {settled
              ? model.historyLength
              : 16} events{:else}events{/if}
        </dd>
      </div>
      <div data-effect="rerun">
        <dt>Runs again</dt>
        <dd class="badges">
          {#each effects.rerun as work (`${work.kind}:${work.name}`)}
            <Badge size="sm">
              {rerunWord(work.kind)} <code>{work.name}</code>
            </Badge>
          {:else}
            <span class="muted">
              {model.historyFailure !== undefined
                ? 'Not known: the History could not be read'
                : model.historyComplete
                  ? 'Nothing'
                  : 'Nothing in the part of the History that was read'}
            </span>
          {/each}
        </dd>
      </div>
      <div data-effect="current">
        <dt>This run</dt>
        <dd>
          {#if model.closed}
            <Badge size="sm">Left as it is</Badge>
          {:else}
            <Badge size="sm" variant="warning">Terminated by the reset</Badge>
          {/if}
        </dd>
      </div>
    </dl>
  </div>
  <div>
    <ReviewOpener
      variant="primary"
      size="md"
      label="Prepare a reset plan"
      active={settled && model.review?.action === 'reset'}
      activeLabel="Reset plan under review"
      onclick={() => model.openReview('reset')}
    />
  </div>
{/if}

<style>
  .step {
    display: grid;
    gap: var(--cinder-space-3);
  }
  /* The button sits under the field, not inside it: an input with an interactive trailing control
     is 42px tall under a touch, below the 44px a finger needs. */
  .lookup {
    display: grid;
    gap: var(--cinder-space-3);
    justify-items: start;
    max-inline-size: 20rem;
  }
  .field {
    inline-size: 100%;
  }
  .badges {
    display: flex;
    flex-wrap: wrap;
    gap: var(--cinder-space-2);
    align-items: center;
  }
  .effects {
    margin: 0;
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(11rem, 1fr));
    gap: var(--cinder-space-4);
  }
  .effects div {
    display: grid;
    gap: var(--cinder-space-1);
    align-content: start;
  }
  .effects dt {
    color: var(--cinder-text-muted);
    font-size: 0.85em;
  }
  .effects dd {
    margin: 0;
  }
  .muted {
    color: var(--cinder-text-muted);
  }
  code {
    font-family: var(--cinder-font-mono);
  }
</style>
